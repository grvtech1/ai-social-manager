// The encoder of the join and of the last pass: the laptop's video chip (Intel Quick Sync), several times quicker, when
// the setting asks for it and it works on this computer; else x264. And the colours of every picture: BT.709.
import { jobSignal } from '../core/job-context.js';
import { ffmpeg } from './ffmpeg.js';

/** BT.709 said of the pictures themselves, in all three tags: always the last filter, or the pictures' own tags win. */
export const BT709 = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709';

/**
 * The pictures converted to BT.709 from what they say they are (RGB would else come out as BT.601). Before BT709: the
 * tag alone only renames the numbers.
 */
export const TO_BT709 = 'scale=out_range=tv:out_color_matrix=bt709,format=yuv420p';

export const HDR = new Set(['arib-std-b67', 'smpte2084']);
// HLG or PQ → SDR BT.709 (the studio compositor and the platforms expect SDR).
export const TONEMAP = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';

const unsaid = (value) => !value || value === 'unknown';

/** The tone map of an HDR picture. It cannot start from a matrix or primaries the file does not name: they are BT.2020. */
export function toneMap(video) {
  const fill = [unsaid(video.color_space) && 'colorspace=bt2020nc', unsaid(video.color_primaries) && 'color_primaries=bt2020'].filter(Boolean);
  return fill.length ? `setparams=${fill.join(':')},${TONEMAP}` : TONEMAP;
}

/**
 * What goes first on a video from outside, so that the conversion after it starts from the truth: an HDR one is brought
 * into BT.709 light (as the join brings it); one that does not say its colours is taken as BT.709 (as the take copies
 * are, take-proxy.js).
 */
export function readColours(probed) {
  const v = probed?.streams?.find((s) => s.codec_type === 'video');
  if (!v) return '';
  if (HDR.has(v.color_transfer)) return `${toneMap(v)},`;
  return unsaid(v.color_space) && !/rgb|bgr|gbr|pal8/.test(v.pix_fmt ?? '') ? 'setparams=colorspace=bt709,' : '';
}

// YouTube asks for no bitrate limit; Instagram takes up to 25 Mbit/s.
const CAP = ['-maxrate', '16M', '-bufsize', '32M'];
const CHIP = ['-c:v', 'h264_qsv', '-preset', 'medium'];
const CHIP_JOIN_QUALITY = 14; // 27 Dec: nearer to the take than x264 veryfast crf 17 in half the time

/** The published picture. `preset`, `crf`: finalEncoder (render.js); the chip takes crf as its quality. */
export function lastPassArgs(encoder, { preset, crf }) {
  // without -b:v the chip silently rates another way, at about a third of the size
  const codec = encoder === 'chip'
    ? [...CHIP, '-global_quality', String(crf), '-b:v', '10M', '-flags', '+cgop', '-forced_idr', '1', '-pix_fmt', 'nv12']
    : ['-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p'];
  return [...codec, '-profile:v', 'high', '-level:v', '4.1', ...CAP];
}

/** The joined takes, which are encoded again later. `extra`: more settings of the encoder, the same for both. */
export const joinArgs = (encoder, { preset, crf, extra = [] }) => (encoder === 'chip'
  ? [...CHIP, '-global_quality', String(CHIP_JOIN_QUALITY), ...extra, '-pix_fmt', 'nv12']
  : ['-c:v', 'libx264', '-preset', preset, '-crf', String(crf), ...extra, '-pix_fmt', 'yuv420p']);

let chip = null; // asked once for each start of the app

/** Whether the chip encodes 30 plain pictures on this computer. */
export function chipWorks({ run = ffmpeg } = {}) {
  chip ??= run(['-f', 'lavfi', '-i', 'color=c=gray:s=1080x1920:r=30', '-frames:v', '30', ...lastPassArgs('chip', { crf: 18 }), '-f', 'null', '-'], { timeoutMs: 60_000 })
    .then(() => true, (error) => {
      if (!jobSignal()?.aborted) return false;
      chip = null; // a cancel says nothing about the chip
      throw error;
    });
  return chip;
}

/**
 * pass(encoder) with 'chip' when `setting` is 'auto' and the chip works, else with 'x264'. A pass the chip fails runs
 * again with x264. `works`: for tests.
 */
export async function withEncoder(setting, pass, { log = () => {}, works = chipWorks } = {}) {
  if (setting !== 'auto') return pass('x264');
  if (!(await works())) {
    log('the video chip cannot encode on this computer, so x264 does it', null, 'warn');
    return pass('x264');
  }
  try {
    return await pass('chip');
  } catch (error) {
    if (jobSignal()?.aborted) throw error;
    log(`the video chip could not encode this, so x264 does it (${String(error.message).slice(0, 160)})`, null, 'warn');
    return pass('x264');
  }
}
