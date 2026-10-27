// Local E4 assembly: selected native clips + real proof, one uninterrupted narration, captions and optional music.
// No provider requests and no post-render publication hooks live here. The caller files the completed master once.
import fs from 'node:fs';
import path from 'node:path';
import { invalid, conflict } from '../../core/errors.js';
import { canonicalJson, sha256, sha256File } from '../../core/util.js';
import { insideDir } from '../../core/safe-paths.js';
import { requireCompleteShotPlan, validateShotPlan } from '../../content/shot-plan.js';
import { ffmpeg, locateFfmpeg, runBinary, probeMp4 } from '../../media/ffmpeg.js';
import { withX264Threads } from '../../media/memory.js';
import { buildAss, assTime, toSrt, toVtt } from '../../media/captions.js';
import { layoutFrame } from '../../media/slides.js';
import { paths } from '../../config.js';
import {buildKineticAss,resolveAccent as resolveKineticAccent} from '../../moves/captions-kinetic.js';
import {fontPaths} from '../../media/fonts.js';

const rateText = ({ num, den }) => `${num}/${den}`;
function ownedNewFolder(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !insideDir(paths.data, dir)) throw invalid('The assembly needs a new derivative folder inside this app data directory');
  let at = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(at) && fs.lstatSync(at).isSymbolicLink()) throw invalid('Assembly cannot write through a linked folder');
    const parent = path.dirname(at); if (parent === at) break; at = parent;
  }
  if (fs.existsSync(dir)) throw conflict('The assembly output folder already exists', 'Use a new derivative folder for every attempt.');
}

async function probeLocal(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 60_000 });
  return JSON.parse(stdout);
}

function narrationCues(words) {
  const cues = [];
  let group = [];
  const flush = () => { if (group.length) cues.push({ start: group[0].start, end: group.at(-1).end, text: group.map((w) => w.text).join(' '), wordTimes: group.map(({ start, end }) => ({ start, end })) }); group = []; };
  for (const w of words) {
    if (group.length && (group.length >= 4 || w.sceneId !== group[0].sceneId || w.start - group.at(-1).end > 0.6)) flush();
    group.push(w);
  }
  flush(); return cues;
}

/**
 * resolveAsset(id) returns the already-authorized local asset {path}. Every source is hashed against the snapshot.
 * This first assembly path supports whole-frame shots; split composites use the existing presenter renderer.
 */
export async function assembleShotVideo({ plan, resolveAsset, outputDir, settings, captions = null, music = null,
  narrationGain = 1, width = 1080, height = 1920, log = () => {} } = {}) {
  plan = validateShotPlan(plan);
  settings = structuredClone(settings);
  captions = captions ? structuredClone(captions) : null;
  music = music ? structuredClone(music) : null;
  const compiled = requireCompleteShotPlan(plan);
  if (compiled.clips.some((c) => c.layout === 'split')) throw invalid('Split shots need the presenter composition renderer; they cannot be flattened into whole-frame clips');
  if (!settings?.production?.captions || !settings?.production?.safeArea || typeof resolveAsset !== 'function') throw invalid('Assembly needs the current caption settings and an authorized local asset resolver');
  if (!Number.isFinite(narrationGain) || narrationGain < 0 || narrationGain > 2
    || !Number.isInteger(width) || !Number.isInteger(height) || width < 108 || height < 192 || width > 1080 || height > 1920
    || width % 2 || height % 2 || Math.abs(width / height - 9 / 16) > 0.001) throw invalid('Choose bounded portrait output dimensions and narration level');
  ownedNewFolder(outputDir);
  const sources = new Map();
  const getSource = async (id, expectedHash) => {
    if (sources.has(id)) {
      const existing = sources.get(id);
      if (existing.sha256 !== expectedHash) throw invalid('The same media ID has conflicting source hashes');
      return existing;
    }
    const asset = await resolveAsset(id);
    if (!asset || typeof asset.path !== 'string' || !path.isAbsolute(asset.path) || !fs.existsSync(asset.path) || !fs.statSync(asset.path).isFile()) throw invalid('A selected source is missing; relink it before assembly');
    const actual = await sha256File(asset.path);
    if (actual !== expectedHash) throw conflict('A selected source changed after this assembly was planned', 'Relink the intended source and review the shot again.');
    const source = { path: asset.path, sha256: actual };
    sources.set(id, source); return source;
  };
  const voice = await getSource(compiled.narration.assetId, compiled.narration.sha256);
  const voiceProbe = await probeLocal(voice.path);
  if (!(voiceProbe.streams ?? []).some((s) => s.codec_type === 'audio') || Number(voiceProbe.format?.duration) + 0.01 < plan.narration.durationSeconds) throw invalid('The continuous narration does not cover the whole shot plan');
  for (const clip of compiled.clips) {
    const source = await getSource(clip.assetId, clip.sha256);
    const p = await probeMp4(source.path);
    if (!(p.streams ?? []).some((s) => s.codec_type === 'video') || Number(p.format?.duration) + 0.01 < clip.sourceMap.sourceOutSeconds) throw invalid('A selected clip is shorter than its required source range');
  }
  let musicSource;
  if (music) {
    if (!Number.isFinite(music.gain) || music.gain < 0 || music.gain > 1 || !/^[a-f0-9]{64}$/.test(music.sha256 ?? '')
      || typeof music.loop !== 'boolean' || (music.duck !== undefined && typeof music.duck !== 'boolean')) throw invalid('Choose a verified music asset, level and explicit loop setting');
    musicSource = await getSource(music.assetId, music.sha256);
    const p = await probeLocal(musicSource.path);
    if (!(p.streams ?? []).some((s) => s.codec_type === 'audio') || (!music.loop && Number(p.format?.duration) + 0.01 < plan.narration.durationSeconds)) throw invalid('The music does not cover the plan; choose its loop setting explicitly');
  }
  const cues = captions ?? narrationCues(plan.narration.words);
  if (!Array.isArray(cues) || cues.length > 2000 || cues.some((c) => typeof c.text !== 'string' || !c.text.trim() || c.text.length > 400
    || !Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start < 0 || c.end <= c.start || c.end > plan.narration.durationSeconds + 0.001
    || (c.wordTimes && (!Array.isArray(c.wordTimes) || c.wordTimes.length > 100 || c.wordTimes.some((w) => !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < c.start || w.end <= w.start || w.end > c.end))))) throw invalid('Caption cues must use the continuous narration clock');
  const captionOptions={settings,frame:layoutFrame(settings)};
  const {ass:baseAss,issues}=settings.production.captions.style==='kinetic' ? buildKineticAss(cues,{...captionOptions,accent:resolveKineticAccent(settings.production.captions.kinetic?.accent??'cardStyle',settings)}) : buildAss(cues,captionOptions);
  if (issues.some((i) => i.severity !== 'warn')) throw invalid('Captions do not fit the final composition', issues);
  const labelStyle = 'Style: AiLabel,Inter SemiBold,30,&H00FFFFFF,&H00FFFFFF,&H00000000,&H70000000,0,0,0,0,100,100,0,0,3,1,0,7,48,48,100,1';
  const aiLabels = compiled.clips.filter((c) => c.label).map((c) => `Dialogue: 1,${assTime(c.startSeconds)},${assTime(c.endSeconds)},AiLabel,,0,0,0,,AI-generated illustration`);
  const ass = baseAss.replace('[Events]', `${labelStyle}\n\n[Events]`) + aiLabels.join('\n') + '\n';
  const fingerprint = sha256(canonicalJson({ engine: 'shot-assembly-v1', plan: compiled.fingerprint, width, height,
    narrationGain, music, cues, captionSettings: settings.production.captions, safeArea: settings.production.safeArea }));
  ownedNewFolder(outputDir);
  fs.mkdirSync(path.dirname(outputDir), { recursive: true });
  fs.mkdirSync(outputDir);
  fs.mkdirSync(path.join(outputDir, 'fonts'));
  for (const file of fontPaths())fs.copyFileSync(file,path.join(outputDir,'fonts',path.basename(file)));
  fs.writeFileSync(path.join(outputDir, 'captions.ass'), ass);
  fs.writeFileSync(path.join(outputDir, 'captions.srt'), toSrt(cues));
  fs.writeFileSync(path.join(outputDir, 'captions.vtt'), toVtt(cues));
  const rate = compiled.fps.num / compiled.fps.den;
  const pieces = [];
  // Sequential encodes respect the laptop's one-heavy-job limit and do not open every source decoder at once.
  await withX264Threads(2, async () => {
    for (const [index, clip] of compiled.clips.entries()) {
      log(`Normalizing shot ${index + 1} of ${compiled.clips.length}`);
      const name = `shot-${String(index).padStart(3, '0')}.mp4`;
      const frames = clip.toFrame - clip.fromFrame;
      await ffmpeg(['-v', 'error', '-protocol_whitelist', 'file', '-ss', String(clip.sourceMap.sourceInSeconds), '-f', 'mp4', '-i', sources.get(clip.assetId).path,
        '-map', '0:v:0', '-vf', `setpts=PTS-STARTPTS,fps=${rateText(compiled.fps)},scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0xf7f7f4,setsar=1`,
        '-frames:v', String(frames), '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', name],
      { cwd: outputDir, timeoutMs: 10 * 60_000 });
      const p = await probeMp4(path.join(outputDir, name));
      if (Number(p.streams.find((s) => s.codec_type === 'video')?.nb_frames) !== frames) throw invalid('A shot did not produce every planned frame; choose sufficient source coverage');
      pieces.push(name);
    }
    fs.writeFileSync(path.join(outputDir, 'pictures.txt'), pieces.map((name) => `file '${name}'`).join('\n') + '\n');
    await ffmpeg(['-v', 'error', '-protocol_whitelist', 'file', '-f', 'concat', '-safe', '1', '-i', 'pictures.txt', '-map', '0:v:0', '-c:v', 'copy', '-an', '-movflags', '+faststart', 'picture.mp4'], { cwd: outputDir });
    const total = Math.max(plan.narration.durationSeconds, compiled.totalFrames / rate);
    const args = ['-v', 'error', '-protocol_whitelist', 'file', '-i', 'picture.mp4', '-protocol_whitelist', 'file', '-i', voice.path];
    let audio = `[1:a:0]volume=${narrationGain},apad=pad_dur=0.05,atrim=duration=${total}[voice]`;
    if (musicSource) {
      const fadeIn = Math.min(music.fadeIn??0.5, total / 4); const fadeOut = Math.min(music.fadeOut??0.8, total / 4);
      args.push(...(music.loop ? ['-stream_loop', '-1'] : []), '-protocol_whitelist', 'file', '-i', musicSource.path);
      audio += `;[2:a:0]volume=${music.gain},atrim=duration=${total},afade=t=in:st=0:d=${fadeIn},afade=t=out:st=${total - fadeOut}:d=${fadeOut}[music]`;
      if (music.duck !== false) audio += ';[voice]asplit=2[heard][side];[music][side]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=250[ducked];[heard][ducked]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95:latency=1[mix]';
      else audio += ';[voice][music]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95:latency=1[mix]';
    } else audio += ';[voice]alimiter=limit=0.95:latency=1[mix]';
    args.push('-filter_complex', audio, '-map', '0:v:0', '-map', '[mix]', '-vf', 'ass=filename=captions.ass:fontsdir=fonts',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-t', String(total), '-movflags', '+faststart', 'master.partial.mp4');
    log('Mixing continuous narration, captions and selected music');
    await ffmpeg(args, { cwd: outputDir, timeoutMs: 10 * 60_000 });
  });
  const pending = path.join(outputDir, 'master.partial.mp4');
  const result = await probeMp4(pending);
  if (!(result.streams ?? []).some((s) => s.codec_type === 'audio') || Math.abs(Number(result.format?.duration) - plan.narration.durationSeconds) > 0.1) throw invalid('The assembled master failed its duration or audio check');
  for (const source of sources.values()) if (await sha256File(source.path) !== source.sha256) throw conflict('A source changed while assembly was running', 'Review the source and render a new snapshot.');
  // Register only after complete mux/probe; no caller can mistake a partial MP4 for a finished master.
  const final = path.join(outputDir, 'master.mp4');
  fs.renameSync(pending, final);
  const hash = await sha256File(final);
  const manifest = { version: 1, status: 'needs-review', fingerprint, shotPlanFingerprint: compiled.fingerprint, master: { file: 'master.mp4', sha256: hash },
    narration: compiled.narration, clips: compiled.clips, music: music ? { assetId: music.assetId, sha256: music.sha256, gain: music.gain, loop: music.loop, duck: music.duck !== false } : null,
    captions: { srt: 'captions.srt', vtt: 'captions.vtt', diagnostics: issues }, creatorReviewRequired: true };
  fs.writeFileSync(path.join(outputDir, 'assembly.json'), JSON.stringify(manifest, null, 2));
  return { status: 'needs-review', videoPath: final, sha256: hash, srtPath: path.join(outputDir, 'captions.srt'), vttPath: path.join(outputDir, 'captions.vtt'),
    manifestPath: path.join(outputDir, 'assembly.json'), durationSeconds: Number(result.format.duration), fingerprint, captionIssues: issues };
}
