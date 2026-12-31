// Quality control. Each check returns {id, group, label, status: pass|warn|fail|manual, detail, fix}.
// fail blocks approval; warn and manual must be explicitly acknowledged by the reviewer.
import fs from 'node:fs';
import path from 'node:path';
import { motionTexts, validatePackage } from '../content/package-schema.js';
import { hoursBetween, parseJson } from '../core/util.js';
import { recordingCheck } from './recording.js';
import { WHERE_VOICE_TIMING } from '../content/caption-reset-hint.js';
import { factsToLookFor, proofChecks } from '../scripting/fact-proof.js';
import { PRIVATE_DETAILS } from '../core/pii.js';
import { FB_FILE } from '../media/fb-version.js';
import { isFastStart, audioStats, silences } from '../media/ffmpeg.js';
import { screenScanCheck } from './screen.js';
import { instagramSafeCheck } from './ig-safe.js';
import { streamDurations } from './stream-durations.js';
import { checkYouTubeChapters } from './chapters.js';
import { captionLongCheck } from './caption-times.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';

const check = (id, group, label, status, detail, fix = null) => ({ id, group, label, status, detail, fix });

// English, Roman Hinglish and Hindi (Devanagari has no \b word edges, so it is matched on its own).
const HARD_HYPE = /\b(guaranteed|100% accurate|get rich|never fails|will replace (all|every)|100\s?%\s?(kaam|pakka|sahi|guarantee|garanti)|guarantee (hai|deta|milegi|milega)|pakk[ae] (paisa|paise|kamai|result)|kabhi fail nahi|raaton[- ]?raat (ameer|lakhpati|crorepati)|ghar baithe lakhon|sab(ki|ke) (naukri|naukriyan|jobs?) (khatam|chali jayegi|kha jayega))\b|(100\s?%\s?(काम|पक्का|सही)|गारंटी|रातों-?रात (अमीर|लखपति|करोड़पति)|घर बैठे लाखों)/i; // hinglish-ok: Hinglish hype-detection pattern for script QC
const SOFT_HYPE = /\b(insane|crazy|game[- ]?changer|mind[- ]?blowing|you won'?t believe|secret (trick|hack)|nobody is talking about|breaking|bawaal|dhamaka|hila (dega|degi|ke rakh)|koi nahi (batata|batayega|bataega)|secret (jugaad|tareeka)|pagal kar (dega|degi)|dimaag hila)\b|(धमाका|बवाल|कोई नहीं बताएगा|दिमाग हिला)/i; // hinglish-ok: Hinglish hype-detection pattern for script QC
const FAKE_EXPERIENCE = /\b(I tested|I tried|we tested|in my test|my results|I found that|watch me|as you can see here|main?ne (khud )?(test|try|check) (kiya|kar ke dekha|karke dekha)|humne (khud )?(test|try|check) (kiya|kar ke dekha|karke dekha)|mere test mein|mere results?)\b|(मैंने (खुद )?(टेस्ट|ट्राई|चेक) (किया|करके देखा)|हमने (खुद )?(टेस्ट|ट्राई|चेक) (किया|करके देखा))/i;
const ATTRIBUTION = /\b(says|said|according to|claims?|announced|reports?|describes?|argues?|calls? it|puts it|recommends?|defines?|draws)\b/i;
const HEDGE = /\b(may|might|could|expected|plans?|aims?|says it will|predict)/i;
const NUMBER = /\b\d+([.,]\d+)?\s?(%|percent|x|times|million|billion|characters|tokens|hours|minutes|seconds|days|years|USD|\$|₹)?\b/i;
const MAX_IG_HASHTAGS = 30; // Instagram's own cap, whatever the setting says
const CAPTION_HASHTAG = /#([\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*)/gu; // letters of any script (Hindi tags count), digits, underscore
/** The different #tags in a caption (case does not matter); a number such as "#1" is not a tag. */
const distinctCaptionTags = (caption) => new Set([...caption.matchAll(CAPTION_HASHTAG)].map((m) => m[1].toLowerCase()).filter((t) => !/^\d+$/.test(t)));
const CTA_PHRASES = /\b(follow|subscribe|save this|share this|comment below|link in bio)\b/i;
const SECRET_PATTERNS = [
  [/sk-(ant-)?[A-Za-z0-9_-]{16,}/, 'API key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS key'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/, 'GitHub token'],
  [/\b(ya29\.|EAA|IGQV|IGAA)[A-Za-z0-9._-]{20,}/, 'access token'],
  ...PRIVATE_DETAILS,
];

/** The words a point's clip draws on screen: a card's texts, a page's stamps, typing and button. */
export const brollTexts = (b) => (b?.kind === 'motion' ? motionTexts(b.motion) : b?.kind === 'page' ? [...(b.page.stamps ?? []).map((s) => s.text), b.page.type?.text, b.page.click?.text, b.page.click?.stamp?.text, b.page.chip].filter(Boolean) : []);

function allText(pkg) {
  return [
    ...pkg.scenes.flatMap((s) => [s.narration, JSON.stringify(s.visual), ...brollTexts(s.broll)]),
    ...pkg.hooks.map((h) => h.text),
    pkg.cover.text,
    pkg.platforms.youtube.title,
    pkg.platforms.youtube.description,
    pkg.platforms.instagram.caption,
  ].join('\n');
}

/** Point 1 as the video opens: a line of his recording that is left out is in the script but does not play. */
function openingOf(pkg, scene) {
  const lines = (pkg.takePlan?.lines ?? []).filter((l) => l.sceneId === scene.id);
  if (!lines.some((l) => l.status === 'dropped')) return scene.narration;
  return lines.filter((l) => l.status !== 'dropped').map((l) => l.text).join(' ');
}

export function contentChecks(pkg, { settings, evidence = [], now = new Date(), lineAiVideo = false, stockShown = false }) {
  const out = [];
  const v = validatePackage(pkg);
  out.push(v.ok ? check('package.valid', 'Content', 'Package structure', 'pass', 'All required fields are present.') : check('package.valid', 'Content', 'Package structure', 'fail', v.issues.slice(0, 5).map((i) => `${i.path}: ${i.message}`).join('; '), 'Edit the script to fix these fields.'));

  const text = allText(pkg);
  out.push(/\[EDIT/i.test(text) ? check('content.placeholders', 'Content', 'No placeholders', 'fail', 'The script still contains [EDIT] placeholders.', 'Write the missing parts in the editor.') : check('content.placeholders', 'Content', 'No placeholders', 'pass', 'No placeholders left.'));

  const factual = pkg.claims.filter((c) => c.type !== 'advice');
  const unsourced = factual.filter((c) => !c.sourceIds.length);
  out.push(unsourced.length ? check('claims.sourced', 'Accuracy', 'Every factual claim has a source', 'fail', `Unsourced: ${unsourced.map((c) => `${c.id} "${c.text.slice(0, 60)}"`).join('; ')}`, 'Link a source, re-label as advice, or remove the claim.') : check('claims.sourced', 'Accuracy', 'Every factual claim has a source', 'pass', `${factual.length} factual claim(s), all sourced.`));

  const sceneById = Object.fromEntries(pkg.scenes.map((s) => [s.id, s]));
  const claimScenes = (cid) => pkg.scenes.filter((s) => s.claimIds.includes(cid));
  const rumorUsed = pkg.claims.filter((c) => c.type === 'rumor' && claimScenes(c.id).some((s) => !/unconfirmed|not confirmed|rumou?r/i.test(s.narration)));
  out.push(rumorUsed.length ? check('claims.rumor', 'Accuracy', 'Rumours are not presented as fact', 'fail', `Rumour claim(s) ${rumorUsed.map((c) => c.id).join(', ')} appear without saying they are unconfirmed.`, 'Say clearly that it is unconfirmed, or remove it.') : check('claims.rumor', 'Accuracy', 'Rumours are not presented as fact', 'pass', 'No unlabelled rumours.'));

  const unattributed = pkg.claims.filter((c) => c.type === 'vendor_claim' && claimScenes(c.id).some((s) => !ATTRIBUTION.test(s.narration) && !pkg.sources.some((src) => c.sourceIds.includes(src.id) && s.narration.includes(src.publisher))));
  out.push(unattributed.length ? check('claims.attribution', 'Accuracy', 'Company claims are attributed', 'warn', `Narration presents ${unattributed.map((c) => c.id).join(', ')} without naming who says it.`, 'Add "…says" / "according to …".') : check('claims.attribution', 'Accuracy', 'Company claims are attributed', 'pass', 'Vendor claims are attributed in narration.'));

  const unhedged = pkg.claims.filter((c) => c.type === 'prediction' && claimScenes(c.id).some((s) => !HEDGE.test(s.narration)));
  out.push(unhedged.length ? check('claims.prediction', 'Accuracy', 'Predictions are labelled', 'warn', `Prediction(s) ${unhedged.map((c) => c.id).join(', ')} sound certain.`, 'Use "expected to", "plans to" or name who predicts it.') : check('claims.prediction', 'Accuracy', 'Predictions are labelled', 'pass', 'No unlabelled predictions.'));

  const numberNoClaim = pkg.scenes.filter((s) => s.role !== 'hook' && s.role !== 'cta' && NUMBER.test(s.narration.replace(/\b(one|two|three)\b/gi, '')) && !s.claimIds.length && /\d/.test(s.narration));
  out.push(numberNoClaim.length ? check('claims.numbers', 'Accuracy', 'Numbers are backed by a claim', 'warn', `Scene(s) ${numberNoClaim.map((s) => s.id).join(', ')} state a number with no linked claim.`, 'Link the claim that supports the number, or confirm it is only an example.') : check('claims.numbers', 'Accuracy', 'Numbers are backed by a claim', 'pass', 'Numeric statements are linked to claims.'));

  const evById = Object.fromEntries(evidence.map((e) => [e.id, e]));
  const linked = pkg.sources.filter((s) => s.evidenceId && evById[s.evidenceId]);
  const bad = linked.filter((s) => ['retracted', 'changed', 'disputed'].includes(evById[s.evidenceId].status));
  const missingEvidence = pkg.sources.filter((s) => s.evidenceId && !evById[s.evidenceId]);
  const unverifiable = linked.filter((s) => evById[s.evidenceId].check_note);
  if (missingEvidence.length) {
    out.push(check('sources.fresh', 'Accuracy', 'Referenced evidence exists', 'fail', `Missing evidence: ${missingEvidence.map((s) => s.id).join(', ')}.`, 'Capture the sources again and update this version.'));
  } else if (pkg.timeSensitive && (!pkg.sources.length || pkg.sources.some((s) => !s.evidenceId) || unverifiable.length)) {
    const flaggedIds = unverifiable.filter((s) => ['changed', 'disputed'].includes(evById[s.evidenceId].status)).map((s) => s.id);
    out.push(check('sources.fresh', 'Accuracy', 'Time-sensitive sources can be checked', 'fail', 'Some sources are uncaptured or their latest check failed. Freshness has not been verified.',
      // a flagged page is cleared by him on the video itself: say where the button is (it sits under More → Sources, easy to miss)
      // only a page marked changed or disputed has the button (src/content/source-confirm.js CONFIRMABLE); a page whose re-check was blocked has none
      flaggedIds.length && pkg.sources.every((s) => s.evidenceId)
        ? `Read ${flaggedIds.join(', ')} and press "Page still says this" if it still holds (in Checks; in the old Studio: More → Sources), or replace the source. The checks then run again.${unverifiable.length > flaggedIds.length ? ' Another source could not be re-checked: open its link, then replace or capture it again.' : ''}`
        : 'Capture accessible primary sources and run QC again.'));
  } else if (pkg.timeSensitive) {
    const maxAge = (pkg.recap ? 35 : settings.research.newsMaxAgeDays) * 24;
    const stale = linked.filter((s) => s.publishedAt && hoursBetween(s.publishedAt, now) > maxAge);
    const unchecked = linked.filter((s) => !evById[s.evidenceId].last_checked_at || hoursBetween(evById[s.evidenceId].last_checked_at, now) > settings.publishing.freshnessRecheckHours);
    if (bad.length) out.push(check('sources.fresh', 'Accuracy', 'Time-sensitive sources still hold', 'fail', `Source(s) ${bad.map((s) => `${s.id} (${evById[s.evidenceId].status})`).join(', ')} changed or were removed.`, 'Open each one (More → Sources): if the page still says what the video cites, press "Page still says this"; otherwise update the script, or reject.'));
    // The age fail hides the "not re-checked" warning below, so its words say whether every source was re-checked: only then may
    // he accept old news with the one tick (src/qc/check-classes.js reads this sentence; a report without it is hard).
    else if (stale.length) {
      const recheck = unchecked.length ? `Not re-checked in the last ${settings.publishing.freshnessRecheckHours}h: ${unchecked.map((s) => s.id).join(', ')}.` : `Every source was re-checked in the last ${settings.publishing.freshnessRecheckHours}h.`;
      out.push(check('sources.fresh', 'Accuracy', 'Time-sensitive sources still hold', 'fail', `Source(s) ${stale.map((s) => s.id).join(', ')} are older than ${pkg.recap ? 35 : settings.research.newsMaxAgeDays} days. ${recheck}`, 'This news has expired; reframe as an explainer or reject.'));
    }
    else if (unchecked.length) out.push(check('sources.fresh', 'Accuracy', 'Time-sensitive sources still hold', 'warn', `Source(s) ${unchecked.map((s) => s.id).join(', ')} not re-checked in the last ${settings.publishing.freshnessRecheckHours}h.`, 'Run QC again shortly before publishing.'));
    else out.push(check('sources.fresh', 'Accuracy', 'Time-sensitive sources still hold', 'pass', 'All sources re-checked recently and unchanged.'));
  } else if (bad.length) {
    out.push(check('sources.fresh', 'Accuracy', 'Sources still hold', 'fail', `Source(s) ${bad.map((s) => s.id).join(', ')} changed or were removed.`, 'Open each one (More → Sources): if the page still says what the video cites, press "Page still says this"; otherwise update the script.'));
  } else {
    out.push(check('sources.fresh', 'Accuracy', 'Sources still hold', 'pass', 'Evergreen topic; no source flagged.'));
  }

  // Figures and dates in the sources' own words, sources agreeing on dates, quote cards word for word. What the app
  // could not check on a page a person confirms anyway is listed with that page under "Sources confirmed by a person".
  const unverified = pkg.sources.filter((s) => !s.verifiedAt && pkg.claims.some((c) => c.type !== 'advice' && c.sourceIds.includes(s.id)));
  out.push(...proofChecks(pkg, evidence, check, { handChecked: new Set(unverified.map((s) => s.id)) }));

  // A sourced fact said over a stock or AI clip shows no source on screen (a page, a quote card or a card does).
  const factualIds = new Set(factual.map((c) => c.id));
  const bare = pkg.scenes.map((s, i) => ({ s, n: i + 1 })).filter(({ s }) => s.claimIds.some((id) => factualIds.has(id)) && ['stock', 'ai'].includes(s.broll?.kind));
  if (factual.length) out.push(bare.length ? check('facts.onscreen', 'Accuracy', 'Sourced facts show their source', 'warn', `Point(s) ${bare.map((b) => b.n).join(', ')} state a sourced fact over a ${bare.map((b) => b.s.broll.kind).join('/')} clip, with no source on screen.`, 'Show the source page or a quote card there (Studio → AI Edit), or a card that names it.') : check('facts.onscreen', 'Accuracy', 'Sourced facts show their source', 'pass', 'No sourced fact plays over a stock or AI clip.'));

  const lookFor = unverified.length ? factsToLookFor(pkg, evidence) : {};
  const toConfirm = (s) => `${s.id} ${s.url}${lookFor[s.id] ? ` (look for ${lookFor[s.id].facts.join(', ')}: ${lookFor[s.id].why})` : ''}`;
  out.push(unverified.length ? check('sources.verified', 'Accuracy', 'Sources confirmed by a person', 'manual', `Open and confirm these support the claims: ${unverified.map(toConfirm).join(' ; ')}`, 'Tick after you have read them.') : check('sources.verified', 'Accuracy', 'Sources confirmed', 'pass', pkg.sources.length ? 'A person confirmed the cited wording on the live page (dates under Sources).' : 'No sources needed (advice only).'));

  const hook = pkg.hooks[pkg.recommendedHook].text;
  const first = pkg.scenes[0];
  // Scene 1 opens with the hook; it may go on with the open loop ("at the end, the fix…").
  if (first.role !== 'hook' || !openingOf(pkg, first).trim().startsWith(hook.trim())) {
    out.push(check('hook.matches', 'Craft', 'Hook opens the video', 'fail', 'Scene 1 narration does not start with the recommended hook.', 'Make scene 1 the chosen hook.'));
  } else {
    const n = hook.match(/\b(two|three|four|five|six|2|3|4|5|6)\b/i)?.[1]?.toLowerCase();
    const want = n ? { two: 2, three: 3, four: 4, five: 5, six: 6 }[n] ?? Number(n) : null;
    const counts = pkg.scenes.flatMap((s) => [s.visual.items?.length, s.visual.steps?.length]).filter(Boolean);
    const narrationCount = new RegExp(`\\b${n}\\b`, 'i');
    if (want && !counts.includes(want) && !pkg.scenes.slice(1).some((s) => narrationCount.test(s.narration))) {
      out.push(check('hook.matches', 'Craft', 'Hook promise is delivered', 'warn', `The hook promises "${n}" but no list or step sequence of ${want} appears.`, 'Match the number in the hook to the content.'));
    } else {
      out.push(check('hook.matches', 'Craft', 'Hook promise is delivered', 'pass', 'Scene 1 is the hook and its promise appears in the body.'));
    }
  }

  const takeaway = pkg.scenes.find((s) => s.role === 'takeaway');
  out.push(takeaway && pkg.topic.takeaway ? check('content.takeaway', 'Craft', 'One clear takeaway', 'pass', pkg.topic.takeaway) : check('content.takeaway', 'Craft', 'One clear takeaway', 'fail', 'No takeaway scene.', 'Add a takeaway scene before the CTA.'));

  const ctaScenes = pkg.scenes.filter((s) => s.role === 'cta');
  const extraCtas = pkg.scenes.filter((s) => s.role !== 'cta' && CTA_PHRASES.test(s.narration));
  if (ctaScenes.length !== 1) out.push(check('content.cta', 'Craft', 'Exactly one CTA', 'fail', `${ctaScenes.length} CTA scenes.`, 'Keep one CTA at the end.'));
  else if (extraCtas.length) out.push(check('content.cta', 'Craft', 'Exactly one CTA', 'warn', `Extra calls to action in ${extraCtas.map((s) => s.id).join(', ')}.`, 'Keep a single CTA at the end.'));
  else out.push(check('content.cta', 'Craft', 'Exactly one CTA', 'pass', `"${pkg.cta.text}"`));

  const hard = text.match(HARD_HYPE);
  const soft = text.match(SOFT_HYPE);
  if (hard) out.push(check('language.hype', 'Craft', 'No exaggerated claims', 'fail', `Contains "${hard[0]}".`, 'Remove absolute or exaggerated promises.'));
  else if (soft) out.push(check('language.hype', 'Craft', 'No exaggerated claims', 'warn', `Contains "${soft[0]}".`, 'Prefer plain, specific wording.'));
  else out.push(check('language.hype', 'Craft', 'No exaggerated claims', 'pass', 'No hype phrases found.'));

  const fake = pkg.scenes.map((s) => s.narration).join(' ').match(FAKE_EXPERIENCE);
  // A test you really ran shows in the video: with a real screen recording, a person confirms the claim.
  const recordedTest = pkg.scenes.some((s) => s.broll?.kind === 'recording' || (s.visual.type === 'media' && s.visual.label === 'Real screen recording'));
  const fakeLabel = 'No invented experience or results';
  if (!fake) out.push(check('content.no_fake_experience', 'Accuracy', fakeLabel, 'pass', 'No first-person test claims.'));
  else if (recordedTest) out.push(check('content.no_fake_experience', 'Accuracy', fakeLabel, 'manual', `Narration says "${fake[0]}"; the video has a real screen recording.`, 'Confirm the recording shows that test and its result.'));
  else out.push(check('content.no_fake_experience', 'Accuracy', fakeLabel, 'fail', `Narration says "${fake[0]}".`, 'Only describe tests you really ran and recorded; otherwise rephrase as steps.'));

  if (settings.audience.language !== pkg.language) {
    out.push(check('content.language', 'Craft', 'Channel language', 'warn', `Script is "${pkg.language}" but the channel language is "${settings.audience.language}".`, 'Use an AI provider or edit the script in the channel language.'));
  }

  const mediaScenes = pkg.scenes.filter((s) => s.visual.type === 'media' && /^Real/.test(s.visual.label));
  if (pkg.demo.required && !mediaScenes.length) {
    out.push(check('demo.present', 'Craft', 'Real demonstration included', pkg.demo.essential ? 'fail' : 'warn', pkg.demo.essential ? 'The narration describes a real test, so the video cannot be approved without the recording of it.' : 'This idea calls for a real screen recording, but the video only has illustrations.', `Record it (${pkg.demo.instructions[0] ?? 'see demo instructions'}), upload it as a "Real screen recording", and add a media scene.`));
  } else {
    out.push(check('demo.present', 'Craft', 'Demonstration', 'pass', mediaScenes.length ? `${mediaScenes.length} real recording/screenshot scene(s).` : 'No demo required for this format.'));
  }

  if (pkg.generation.method === 'template' && pkg.topic.pillar === 'news') {
    out.push(check('content.original_value', 'Craft', 'Adds original educational value', 'warn', 'Template news draft: it restates the announcement with honest unknowns but little explanation.', 'Add your own explanation or example, or configure an AI provider and regenerate.'));
  } else if (pkg.generation.method === 'ai') {
    out.push(check('content.original_value', 'Craft', 'Adds original educational value', 'manual', 'AI-drafted script: read it once as a viewer. Is there one specific, useful example?', 'Edit until the answer is yes.'));
  } else {
    out.push(check('content.original_value', 'Craft', 'Adds original educational value', 'pass', 'Authored lesson with a specific example and takeaway.'));
  }

  const yt = pkg.platforms.youtube;
  const ig = pkg.platforms.instagram;
  const metaIssues = [];
  if (yt.title.length > 100 || /[<>]/.test(yt.title)) metaIssues.push('YouTube title too long or contains < >');
  if (Buffer.byteLength(yt.description, 'utf8') > 5000 || /[<>]/.test(yt.description)) metaIssues.push('YouTube description over 5000 bytes or contains < >');
  if (yt.tags.join(',').length > 500) metaIssues.push('YouTube tags over 500 characters');
  if (ig.caption.length > 2200) metaIssues.push('Instagram caption over 2200 characters');
  if (ig.hashtags.length > Math.min(30, settings.publishing.instagram.maxHashtags)) metaIssues.push(`More than ${settings.publishing.instagram.maxHashtags} hashtags`);
  out.push(metaIssues.length ? check('metadata.limits', 'Platform', 'Titles and captions within limits', 'fail', metaIssues.join('; '), 'Shorten the field.') : check('metadata.limits', 'Platform', 'Titles and captions within limits', 'pass', `YouTube title ${yt.title.length}/100, caption ${ig.caption.length}/2200, ${ig.hashtags.length} hashtags.`));

  // The caption already ends with the hashtag list, so the distinct #tags of the whole text are counted (not list + text).
  const captionTags = distinctCaptionTags(ig.caption);
  const tagLimit = Math.min(MAX_IG_HASHTAGS, settings.publishing.instagram.maxHashtags);
  if (captionTags.size > tagLimit) out.push(check('instagram.caption_hashtags', 'Platform', 'Instagram caption hashtags', 'warn', `The Instagram caption has ${captionTags.size} different #tags (limit ${tagLimit}).`, 'Take some #tags out of the caption text.'));

  const leaks = SECRET_PATTERNS.filter(([re]) => re.test(text)).map(([, name]) => name);
  out.push(leaks.length ? check('privacy.text', 'Privacy', 'No credentials or personal data in text', 'fail', `Looks like: ${leaks.join(', ')}.`, 'Remove it from script and metadata.') : check('privacy.text', 'Privacy', 'No credentials or personal data in text', 'pass', 'No keys, tokens, emails or phone numbers found.'));

  const hostOf = (u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return null;
    }
  };
  const allowedHosts = new Set(pkg.sources.filter((s) => s.linkTrusted !== false).map((s) => hostOf(s.url)).filter(Boolean));
  const foreign = [...text.matchAll(/https?:\/\/[^\s)>\]"']+/gi)].map((m) => m[0]).filter((u) => !allowedHosts.has(hostOf(u)));
  const ownHandles = [settings.brand.handles.instagram, settings.brand.handles.youtube].filter(Boolean).map((h) => h.replace(/^@/, '').toLowerCase());
  const strangers = [...new Set([...text.matchAll(/(^|[\s(])@([A-Za-z0-9_.]{2,30})/g)].map((m) => m[2].toLowerCase()))].filter((h) => !ownHandles.includes(h));
  out.push(foreign.length || strangers.length
    ? check('content.links', 'Privacy', 'No unexpected links or @mentions', 'warn', `${foreign.length ? `Links not from a trusted source: ${foreign.slice(0, 3).join(', ')}. ` : ''}${strangers.length ? `Mentions: @${strangers.slice(0, 3).join(', @')}.` : ''}`, 'Remove anything you did not add on purpose.')
    : check('content.links', 'Privacy', 'No unexpected links or @mentions', 'pass', 'Only source links and your own handles.'));

  const d = pkg.disclosures;
  const needs = [];
  if (d.syntheticVoice) needs.push('synthetic narration (noted in descriptions)');
  if (d.aiGeneratedVisuals) needs.push('AI-generated images (labelled on screen)');
  if (d.syntheticPresenter) needs.push('AI avatar presenter (tagged on screen; both platform AI labels on)');
  if (d.syntheticVideo) needs.push('AI-generated video clips (tagged on screen; both platform AI labels on)');
  if (d.sponsorship) needs.push(`sponsorship: turn on the platform's paid-partnership label (${d.sponsorship})`);
  const disclosureDetail = `${needs.length ? `Needs: ${needs.join('; ')}.` : 'Nothing special to disclose.'} Meta AI label (Instagram and Facebook): ${ig.isAiGenerated ? 'ON' : 'off'}. YouTube "altered or synthetic content": ${yt.containsSyntheticMedia ? 'ON' : 'off'} (only for realistic depictions of real people, places or events).`;
  // A standing decision covers only the standard case: no AI images and no sponsorship.
  const standard = !d.aiGeneratedVisuals && !d.sponsorship && !d.syntheticPresenter && !d.syntheticVideo && ig.isAiGenerated === Boolean(d.syntheticVoice) && !yt.containsSyntheticMedia;
  const nothing = !needs.length && !ig.isAiGenerated && !yt.containsSyntheticMedia;
  // `stockShown`, `lineAiVideo`: a stock clip or an AI video shown as a line itself or over his words, which only the assets table can tell (media/stock.js, content/line-facts.js).
  const stockUsed = stockShown || pkg.scenes.some((s) => s.broll?.kind === 'stock');
  const aiClips = lineAiVideo || pkg.scenes.some((s) => s.broll?.kind === 'ai' && s.broll.assetId);
  // Real people on screen (you, or strangers in stock footage) always get a human look before
  // publishing — this check cannot be pre-acknowledged for auto-publishing.
  const presenter = pkg.presenter?.mode ?? 'none';
  if (presenter !== 'none' || stockUsed || aiClips) {
    const what = [presenter !== 'none' ? `the ${presenter === 'avatar' ? 'AI avatar' : presenter} presenter` : null, stockUsed ? 'the stock clips' : null, aiClips ? 'the AI clips' : null].filter(Boolean).join(' and ');
    out.push(check('presenter.review', 'Privacy', 'People on screen look right', 'manual', `Watch ${what}: no bystanders, private screens or documents in view, nobody shown in a bad light, stock never posing as a real demo, and AI clips with no real or famous people, logos or app screens.`, 'Watch the whole video once, then acknowledge.'));
  }
  if (stockUsed && !d.stockFootage) out.push(check('disclosure.stock', 'Rights', 'Stock footage credited', 'warn', 'Stock clips are used but the descriptions do not credit Pexels.', 'Re-pick the clip in Studio → Layout & media (credits are added automatically).'));
  if (d.syntheticPresenter && !(ig.isAiGenerated && yt.containsSyntheticMedia)) {
    out.push(check('disclosure.ai', 'Platform', 'AI avatar disclosed', 'fail', 'The presenter is an AI avatar, but the Instagram AI label or YouTube "altered or synthetic content" is off.', 'Set the presenter again in Studio → Layout & media, or turn both labels on in the metadata editor.'));
  } else if ((aiClips || d.syntheticVideo) && !(d.syntheticVideo && ig.isAiGenerated && yt.containsSyntheticMedia)) {
    out.push(check('disclosure.ai', 'Platform', 'AI clips disclosed', 'fail', 'AI-generated clips are used, but the disclosure, the Instagram AI label or YouTube "altered or synthetic content" is off.', 'Attach the clip again in Studio → Layout & media (labels are set automatically), or turn both labels on in the metadata editor.'));
  } else if (nothing) {
    out.push(check('disclosure.ai', 'Platform', 'AI and sponsorship disclosures', 'pass', 'Your own voice, no AI imagery, no sponsorship: nothing to disclose, both AI labels off.'));
  } else out.push(settings.review?.acceptStandardAiDisclosure && standard
    ? check('disclosure.ai', 'Platform', 'AI and sponsorship disclosures', 'pass', `${disclosureDetail} Accepted by your standing decision (Setup → Publishing).`)
    : check('disclosure.ai', 'Platform', 'AI and sponsorship disclosures', 'manual', disclosureDetail, 'Confirm both settings are right for this video (edit them in the metadata editor). To stop seeing this for the standard AI-voice case, turn on "Standing decision: accept the standard AI-voice disclosure (no AI images, no sponsorship) without asking each time" in Setup → Publishing.'));
  return out;
}

function sceneLabel(timings, sceneId) {
  const i = timings.scenes.findIndex((s) => s.sceneId === sceneId);
  return i >= 0 ? `scene ${i + 1}` : sceneId;
}

const CAPTION_MATCH = ['captions.match', 'Captions'];

/** Your recording timed by "next point" markers: was every point spoken, and whose words do the captions show? */
function markerCaptionCheck(timings) {
  // Script captions timed from your pauses (Hinglish): a point counts as silent when the sound
  // itself holds no speech there. The recogniser's word list is no guide for a language it
  // cannot write in the script's alphabet (it reported whole spoken points as "not heard").
  const byPauses = timings.sentenceTiming === 'pauses' && timings.captionSource !== 'spoken';
  const silent = (byPauses ? timings.unspokenScenes ?? [] : timings.unheardScenes ?? []).map((i) => i + 1);
  if (silent.length) return check(...CAPTION_MATCH, 'Every point was spoken', 'warn', `No speech was heard in point(s) ${silent.join(', ')} of your recording.`, 'Re-record, or remove those scenes.');
  if (timings.captionSource === 'spoken') return check(...CAPTION_MATCH, 'Narration and captions agree', 'pass', 'Scenes follow your "next point" markers; captions show what you actually said.');
  // Script captions over a freely spoken recording (e.g. Hinglish): a person checks the words.
  const how = byPauses ? 'captions show your script lines, each sentence timed from your pauses' : 'captions show your script lines';
  return check(...CAPTION_MATCH, 'Narration and captions agree', 'manual', `Scenes follow your "next point" markers; ${how}.`, 'Play it once: if you changed a line a lot while speaking, edit that scene\'s text to match what you said.');
}

/** Do the captions agree with what was said? Decided from how the recording was timed. */
/**
 * The hand-made captions that need a look (the render's captionIssues with a `kind`: review, hidden, not_placed). No row when
 * there are none. A caption a preview could not place is a fail: the video he approves must not be missing words he typed.
 */
export function captionFollowCheck(timings) {
  const found = (timings.captionIssues ?? []).filter((i) => i.kind);
  if (!found.length) return null;
  const lost = found.some((i) => i.kind === 'not_placed');
  return check('captions.followed', 'Captions', 'Hand-made captions are on their words', lost ? 'fail' : 'warn',
    found.slice(0, 4).map((i) => i.reason).join(' ') + (found.length > 4 ? ` (and ${found.length - 4} more)` : ''),
    lost ? 'Apply your latest edit, wait until the video has been rebuilt, then make the video again. ' + WHERE_VOICE_TIMING : 'Open this video in the older layout (add ?ui=2 to the address), go to Edit, then Captions, check these captions and save them again.');
}

export function captionMatchCheck(timings) {
  if (timings.timingMethod === 'external_edit_timeline') {
    return check(...CAPTION_MATCH, 'Narration and captions agree', 'manual',
      'Scene and caption times came from the finished edit. The app has the cut timings and captions for seeking and export.',
      'Watch once with sound and check the burned-in captions against the words you hear.');
  }
  // A transcript saved with the clip: only a recogniser's or a person's word times count as heard.
  // Script words spread over a sentence (or a transcript that does not say how it was made) have
  // valid timestamps but nobody has confirmed them against the voice.
  const tp = timings.transcriptProvenance;
  if (tp && !tp.heard) {
    const how = tp.method === 'unspecified' ? 'its timing method was not recorded' : tp.estimatedWords ? `${tp.estimatedWords} of ${tp.words} word times are estimated (script words spread over their sentence)` : `its words were timed by "${tp.method}"`;
    return check(...CAPTION_MATCH, 'Captions match the spoken words', 'manual', `The transcript saved with the clip (${tp.source}): ${how}.`, 'Play it at normal speed with sound: every caption word must be the word spoken, as it is spoken. Fix the transcript, then render again.');
  }
  if (timings.timingMethod === 'estimated_from_word_count') {
    return check(...CAPTION_MATCH, 'Narration and captions agree', 'manual', `Your recording: captions come from the script, timing is estimated${timings.timingNote ? ` (${timings.timingNote})` : ''}.`, 'Play it once — does the recording match the script word for word, in time?');
  }
  if (timings.timingMethod === 'scene_markers') return markerCaptionCheck(timings);
  if (timings.timingMethod === 'measured_word_timestamps') {
    const pct = Math.round((timings.timingCoverage ?? 0) * 100);
    const unheard = (timings.unheardScenes ?? []).map((i) => i + 1);
    const spokenCaps = timings.captionSource === 'spoken';
    if (unheard.length) return check(...CAPTION_MATCH, 'Your recording covers the whole script', 'warn', `Scene(s) ${unheard.join(', ')} were barely heard in your recording (${pct}% of the script matched overall).`, 'Re-record including those lines, or use talking-points mode (it marks each scene).');
    if (pct < 85 && !spokenCaps) return check(...CAPTION_MATCH, 'Narration and captions agree', 'warn', `${pct}% of the script words were heard as written — captions show the script, so they may differ from what you said.`, 'Switch captions to "what I said" (Setup → Production), or edit the script to match.');
    return check(...CAPTION_MATCH, 'Narration and captions agree', 'pass', `${spokenCaps ? `Captions show what you actually said, timed word by word (${pct}% of the script matched).` : `Timed to your voice: ${pct}% of the script words matched word by word.`}${timings.timingNote ? ` Note: ${timings.timingNote}.` : ''}`);
  }
  return check(...CAPTION_MATCH, 'Narration and captions agree', 'pass', 'Captions are generated from the exact narration text and timed against each scene\'s measured audio.');
}

// What each platform takes, checked 31 Dec 2026:
// YouTube Shorts, up to 3 minutes: https://support.google.com/youtube/answer/15424877
// Instagram Reels (publishing API), 3 s to 15 min: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media
// Facebook Reels (publishing API), 3 to 90 s: https://developers.facebook.com/documentation/video-api/guides/reels-publishing
const LENGTH_LIMITS = Object.freeze({
  youtube: { name: 'YouTube Shorts', most: 180, mostWords: '3 min' },
  instagram: { name: 'Instagram Reels', most: 900, mostWords: '15 min' },
  facebook: { name: 'Facebook Reels', most: 90, mostWords: '90 s' },
});
const LEAST_SECONDS = 3;
const OWN_AT_LEAST = 3;

/**
 * The video's length, judged by the real limits of the platforms he chose: a fail names the platform that would not
 * take it. Facebook's 90 s is facebookVersionCheck's job (a shorter Facebook version), so it never fails here. Beside
 * that, a small note when it is shorter or longer than his last posted videos (own: their seconds).
 */
export function durationCheck(dur, { platforms = [], own = [] } = {}) {
  const chosen = (platforms.length ? platforms : ['youtube', 'instagram']).filter((id) => LENGTH_LIMITS[id]);
  const names = (ids) => ids.map((id) => LENGTH_LIMITS[id].name).join(', ');
  const make = (status, detail, fix = null) => check('video.duration', 'Video', 'Duration', status, detail, fix);
  if (dur < LEAST_SECONDS) return make('fail', `${dur.toFixed(1)}s is too short: ${names(chosen)} need at least ${LEAST_SECONDS} s.`, 'Make the script longer.');
  const over = chosen.filter((id) => id !== 'facebook' && dur > LENGTH_LIMITS[id].most);
  if (over.length) {
    return make('fail', `${dur.toFixed(1)}s is too long for ${over.map((id) => `${LENGTH_LIMITS[id].name} (${LENGTH_LIMITS[id].mostWords} at most)`).join(' and ')}.`, 'Make the script shorter, or take that platform off in Setup.');
  }
  if (own.length >= OWN_AT_LEAST) {
    const low = Math.round(Math.min(...own));
    const high = Math.round(Math.max(...own));
    const side = Math.round(dur) < low ? 'shorter' : Math.round(dur) > high ? 'longer' : null;
    if (side) return make('warn', `${dur.toFixed(1)}s is ${side} than your last posted videos (${low}–${high} s). This is only a note.`, 'Nothing to fix if the story needs it.');
  }
  return make('pass', `${dur.toFixed(1)}s.`);
}

/**
 * Facebook Reels take 90 s at most: a longer video goes to Facebook as its Facebook version. A version that
 * leaves points out is a warning naming each one, for his OK (never a silent pass). null when not needed.
 * fb: the render's timings.fbVersion; fileExists: whether its file is beside the video.
 */
export function facebookVersionCheck({ settings, dur, fb, fileExists }) {
  if (!settings.publishing.platforms.includes('facebook') || !(dur > 90)) return null;
  const label = 'A Facebook version that fits a Reel';
  if (!(fb && fb.seconds <= 90 && fileExists)) {
    return check('facebook.version', 'Platform', label, 'warn', `The video is ${dur.toFixed(0)} s; Facebook Reels take 90 s at most and no Facebook version was made.`, "On the video page click 'Create Facebook version' (no re-render needed), watch the cut, then click 'Facebook cut looks good'; or post the full video to Facebook manually.");
  }
  if (fb.dropped?.length) {
    const points = fb.droppedPoints ?? fb.dropped.map((sceneId) => ({ sceneId, point: null, seconds: null, words: '' }));
    const list = points.map((d) => `${d.point ? `point ${d.point}` : d.sceneId}${d.words ? ` "${d.words}"` : ''}${Number.isFinite(d.seconds) ? ` (${fb.timingSource === 'estimated' ? 'about ' : ''}${d.seconds} s)` : ''}`).join('; ');
    // An estimated or caption-derived cut that is not yet confirmed: say so here too (an estimated cut always drops points).
    const unconfirmed = fb.needsReview && !fb.reviewedAt;
    const caveat = !unconfirmed ? '' : fb.timingSource === 'estimated'
      ? ' Its point times are estimated from the script (this video has no captions or scene timings), so the joins may fall in the wrong place.'
      : ' Its joins (estimated from captions, or made on an already approved video) are not confirmed yet and may fall mid-shot.';
    const fix = `${unconfirmed ? "Watch the Facebook version first, and click 'Facebook cut looks good' if the joins are right. Then tick this" : 'Tick this'} if Facebook may go without those points. Otherwise make the video 90 s or shorter, or post the whole video on Facebook by hand.`;
    return check('facebook.version', 'Platform', label, 'warn', `Facebook Reels take 90 s at most, so the Facebook version (${fb.seconds} s) leaves out ${fb.dropped.length} point(s): ${list}. YouTube and Instagram get the whole video.${caveat}`, fix);
  }
  // 29 Oct 2026: cuts built from caption-derived scene boundaries (imported videos) may fall
  // mid-shot — the joins were not planned at real scene edges. He must watch before approving.
  if (fb.needsReview) {
    if (fb.reviewedAt) {
      return check('facebook.version', 'Platform', label, 'pass', `${fb.seconds} s for Facebook, every point in; reviewed and confirmed by creator.`);
    }
    return check('facebook.version', 'Platform', label, 'warn',
      fb.timingSource === 'estimated'
        ? `Facebook cut point times are estimated from the script, each point by its share of the words (this video has no captions or scene timings) — watch the joins (${fb.seconds} s, every point in).`
        : `Facebook cut scene joins are estimated from captions — watch the joins (${fb.seconds} s, every point in).`,
      'Watch the Facebook version; if the cuts look right tick this; otherwise shorten the video to 90 s or less.');
  }
  return check('facebook.version', 'Platform', label, 'pass', `${fb.seconds} s for Facebook, every point in; YouTube and Instagram get the whole video.`);
}

/**
 * When a camera video was rendered as recorded because AI Edit could not run, the reason survives
 * in timings_json.aiEdit. This check surfaces it so he always knows before reviewing.
 * Returns a 'warn' check when ran is false, or null when AI Edit ran (or there is no record).
 * Exported separately so unit tests can call it without a real video file.
 */
export function aiEditSkippedCheck(timings) {
  if (!timings?.aiEdit || timings.aiEdit.ran !== false) return null;
  return check('edit.ai_skipped', 'Video', 'AI Edit ran for this video', 'warn',
    `AI Edit did not run: ${timings.aiEdit.reason ?? 'unknown reason'}.`, aiEditResume(timings.aiEdit));
}

/** Where to pick AI Edit up again after it did not run ({ reason, step } from timings_json.aiEdit): QC and Studio say the same. */
export function aiEditResume({ reason = '', step = 'routing' } = {}) {
  return AI_EDIT_RESUME[step === 'transcribe' && /kaggle/i.test(reason) ? 'kaggle' : step] ?? AI_EDIT_RESUME.routing;
}

// Where to pick AI Edit up again, by the step that stopped it; the buttons are the ones on Studio → AI Edit.
const AI_EDIT_RESUME = Object.freeze({
  kaggle: 'When Kaggle has GPU time again (Operations → Costs) and the cloud is on (Setup → Advanced), open Studio → AI Edit and press Transcribe, then Choose the best takes and Join.',
  transcribe: 'Open Studio → AI Edit and press Transcribe, then Choose the best takes and Join.',
  plan: 'Open Studio → AI Edit and press Choose the best takes, then Join.',
  join: 'Open Studio → AI Edit and press Join and use as the camera clip.',
  routing: 'To cut it line by line, open Studio → AI Edit: Transcribe, Choose the best takes, Join. Recordings go through AI Edit by themselves only while that switch, the cloud and the lines engine are on (Setup).',
});

export async function renderChecks(render, { settings, pkg = null, ownLengths = [] }) {
  const out = [];
  if (!render || !render.video_path || !fs.existsSync(render.video_path)) {
    const gone = filmDeletedAt(render);
    return [check('video.present', 'Video', 'Rendered video exists', 'fail', gone ? filmDeletedLine(gone) : 'No rendered video file.', 'Render the video.')];
  }
  const probe = parseJson(render.probe_json, {});
  const timings = parseJson(render.timings_json, { scenes: [], slideIssues: [], captionIssues: [] });
  const v = probe.streams?.find((s) => s.codec_type === 'video') ?? {};
  const a = probe.streams?.find((s) => s.codec_type === 'audio') ?? {};
  const fmtIssues = [];
  if (v.codec_name !== 'h264') fmtIssues.push(`video codec ${v.codec_name}`);
  if (v.width !== 1080 || v.height !== 1920) fmtIssues.push(`${v.width}×${v.height}`);
  if (v.pix_fmt !== 'yuv420p') fmtIssues.push(v.pix_fmt);
  if (v.r_frame_rate !== '30/1') fmtIssues.push(`${v.r_frame_rate} fps`);
  if (a.codec_name !== 'aac' || Number(a.sample_rate) !== 48000) fmtIssues.push(`audio ${a.codec_name} ${a.sample_rate} Hz`);
  out.push(fmtIssues.length ? check('video.format', 'Video', 'Encoding (H.264 1080×1920 30fps, AAC 48kHz)', 'fail', fmtIssues.join(', '), 'Re-render.') : check('video.format', 'Video', 'Encoding (H.264 1080×1920 30fps, AAC 48kHz)', 'pass', `H.264 ${v.profile}, ${v.width}×${v.height}, yuv420p, 30 fps; AAC 48 kHz ${a.channels} ch.`));
  const ends = streamDurations(probe);
  if (ends) out.push(check('video.stream_durations', 'Video', 'Audio and video end together', ends.status, ends.detail, ends.fix));
  out.push(isFastStart(render.video_path) ? check('video.faststart', 'Video', 'Web-optimised MP4 (fast start)', 'pass', 'moov atom precedes media data.') : check('video.faststart', 'Video', 'Web-optimised MP4 (fast start)', 'fail', 'moov atom is at the end.', 'Re-render.'));

  const size = fs.statSync(render.video_path).size;
  out.push(size > 300 * 1024 * 1024 ? check('video.size', 'Video', 'File size', 'fail', `${(size / 1e6).toFixed(1)} MB exceeds Instagram's 300 MB API limit.`, 'Shorten the video.') : check('video.size', 'Video', 'File size', 'pass', `${(size / 1e6).toFixed(1)} MB.`));

  // Instagram's published Reel rules (src/qc/ig-safe.js): a warning only, never a failure and never an approval.
  const igSafe = instagramSafeCheck({ settings, probe, file: render.video_path, size });
  if (igSafe) out.push(igSafe);

  const dur = Number(probe.format?.duration ?? render.duration_s);
  const p = settings.production;
  out.push(durationCheck(dur, { platforms: settings.publishing.platforms, own: ownLengths }));

  // AI Edit ran or was skipped: always check before approving so he knows if this video
  // bypassed the edit pipeline (Kaggle quota, cloud off, or a step that failed).
  const aiEditWarn = aiEditSkippedCheck(timings);
  if (aiEditWarn) out.push(aiEditWarn);

  const stats = await audioStats(render.video_path);
  if (stats.maxVolumeDb !== null && stats.maxVolumeDb >= 0) out.push(check('audio.clipping', 'Audio', 'No clipping', 'fail', `Peak ${stats.maxVolumeDb} dB.`, 'Re-render; check uploaded narration levels.'));
  else out.push(check('audio.clipping', 'Audio', 'No clipping', Number.isFinite(stats.truePeakDbfs) && stats.truePeakDbfs > -1 ? 'warn' : 'pass', `Sample peak ${stats.maxVolumeDb} dB, true peak ${stats.truePeakDbfs} dBFS.`));
  const lufs = stats.integratedLufs;
  out.push(Number.isFinite(lufs) && lufs >= -16.5 && lufs <= -11.5 ? check('audio.loudness', 'Audio', 'Loudness for mobile (~−14 LUFS)', 'pass', `${lufs} LUFS integrated.`) : check('audio.loudness', 'Audio', 'Loudness for mobile (~−14 LUFS)', 'warn', `${lufs} LUFS integrated (target −14).`, 'Re-render; check narration source.'));
  out.push(stats.meanVolumeDb !== null && stats.meanVolumeDb < -35 ? check('audio.intelligible', 'Audio', 'Narration is audible', 'fail', `Mean volume ${stats.meanVolumeDb} dB.`, 'Re-record or re-render narration.') : check('audio.intelligible', 'Audio', 'Narration is audible', 'pass', `Mean volume ${stats.meanVolumeDb} dB.`));
  const gaps = (await silences(render.video_path, { minSeconds: 1.6 })).filter((g) => g >= 1.6);
  out.push(gaps.length ? check('audio.silence', 'Audio', 'No dead air', 'warn', `${gaps.length} silence(s) longer than 1.6s (max ${Math.max(...gaps).toFixed(1)}s).`, 'Tighten scene padding or the narration.') : check('audio.silence', 'Audio', 'No dead air', 'pass', 'No long silences.'));

  // Facebook Reels take 90 s at most: a longer video goes to Facebook as its Facebook version.
  const fbCheck = facebookVersionCheck({ settings, dur, fb: timings.fbVersion ?? null, fileExists: Boolean(render.dir) && fs.existsSync(path.join(render.dir, FB_FILE)) });
  if (fbCheck) out.push(fbCheck);

  // Chapter timestamps in the YouTube description (none written: nothing to check, no row).
  const chapters = checkYouTubeChapters(pkg?.platforms?.youtube?.description, dur);
  if (chapters.found) out.push(check('youtube.chapters', 'Platform', 'YouTube chapters', chapters.ok ? 'pass' : 'warn', chapters.ok ? chapters.detail : `Chapter timestamps: ${chapters.detail}. YouTube shows chapters only on regular (non-Shorts) videos, and these timestamps would not work as chapters.`, chapters.ok ? null : 'Fix the timestamp lines in the YouTube description (YouTube only shows chapters when they start at 0:00, run in order, are at least 10 s apart and there are at least 3)'));

  const capFail = (timings.captionIssues ?? []).filter((i) => !i.kind && i.severity !== 'warn');
  const capWarn = (timings.captionIssues ?? []).filter((i) => !i.kind && i.severity === 'warn');
  if (capFail.length) out.push(check('captions.fit', 'Captions', 'Captions readable and not clipped', 'fail', capFail.slice(0, 3).map((i) => `"${i.text}" ${i.reason}`).join('; '), 'Shorten the narration phrase or lower caption size.'));
  else if (capWarn.length) out.push(check('captions.fit', 'Captions', 'Captions readable and not clipped', 'warn', `${capWarn.length} caption(s) shown very briefly, e.g. "${capWarn[0].text}".`, 'Slow the voice rate or shorten sentences.'));
  else out.push(check('captions.fit', 'Captions', 'Captions readable and not clipped', 'pass', `${timings.captionCues} caption chunks, all inside the safe area.`));

  for (const found of [captionFollowCheck(timings), captionLongCheck(timings)]) if (found) out.push(found);
  out.push(captionMatchCheck(timings));
  // A stray frame at a cut (another shot's, or black) looks broken: the render checked every cut
  // frame by frame on the finished video (src/qc/cut-frames.js); its result is read here.
  const cutFrames = timings.cutFrames;
  if (Number.isInteger(cutFrames?.checked) && cutFrames.checked > 0) {
    const stray = (Array.isArray(cutFrames.stray) ? cutFrames.stray : []).filter((s) => Number.isFinite(s?.t)).slice(0, 20);
    out.push(stray.length
      ? check('cuts.frames', 'Video', 'No stray frame at a cut', 'warn', stray.slice(0, 5).map((s) => `${s.kind === 'black' ? 'a black frame' : 'a stray frame'} at ${Number(s.t).toFixed(2)} s`).join('; '), 'Play those moments frame by frame; render again. A cut should go straight from one shot to the next.')
      : check('cuts.frames', 'Video', 'No stray frame at a cut', 'pass', `${cutFrames.checked} cut(s) checked frame by frame.`));
  }
  const recording = recordingCheck(timings.recording);
  if (recording) out.push(recording);

  const slide = timings.slideIssues ?? [];
  out.push(slide.length ? check('slides.fit', 'Video', 'On-screen text fits the safe area', 'fail', slide.slice(0, 4).map((s) => `${sceneLabel(timings, s.sceneId)}: ${s.issue}`).join('; '), 'Shorten the on-screen text.') : check('slides.fit', 'Video', 'On-screen text fits the safe area', 'pass', `Safe area: top ${p.safeArea.top}px, bottom ${p.safeArea.bottom}px, sides ${p.safeArea.left}/${p.safeArea.right}px.`));

  const assets = parseJson(render.assets_json, []);
  const unknownRights = assets.filter((x) => !x.usage_rights || x.usage_rights === 'unknown');
  const music = assets.find((x) => x.kind === 'music');
  const musicBad = music && settings.publishing.platforms.some((pl) => !(music.platforms ?? []).includes(pl));
  if (unknownRights.length) out.push(check('assets.rights', 'Rights', 'Every asset has recorded usage rights', 'fail', unknownRights.map((x) => x.name).join(', '), 'Record rights in Assets or remove the asset.'));
  else if (musicBad) out.push(check('assets.rights', 'Rights', 'Music licensed for every destination', 'fail', `"${music.name}" is not licensed for all target platforms.`, 'Use music licensed for each platform you publish to.'));
  else out.push(check('assets.rights', 'Rights', 'Every asset has recorded usage rights', 'pass', assets.map((x) => `${x.name} (${x.usage_rights})`).join('; ')));

  // Captured web pages too: photos, emails and phone numbers are hidden automatically, but a name
  // or a private detail only a person can see still needs his look.
  const unchecked = assets.filter((x) => ['screenshot', 'screen_recording', 'page_still'].includes(x.kind) && !x.privacy_checked);
  out.push(unchecked.length ? check('privacy.media', 'Privacy', 'Screens show no private information', 'fail', `Not yet privacy-checked: ${unchecked.map((x) => x.name).join(', ')}.`, 'Open each one and look for names, emails, tokens, tabs and notifications; then press "I checked it" next to it, just below.') : check('privacy.media', 'Privacy', 'Screens show no private information', 'pass', assets.some((x) => ['screenshot', 'screen_recording', 'page_still'].includes(x.kind)) ? 'All screen media marked as privacy-checked.' : 'No screen captures used.'));

  // Screen tutorial scan: blur status, OCR coverage, render freshness. Never returns 'fail'.
  out.push(screenScanCheck({ timings, assets }));

  // Real web pages: every highlight was found on the captured page (a missing one is simply not shown).
  const pageNotes = timings.pageNotes ?? [];
  if (pageNotes.length) out.push(check('pages.highlights', 'Video', 'Page highlights are on their pages', 'warn', pageNotes.map((n) => `${sceneLabel(timings, n.sceneId)}: not on the page: ${n.missing.map((m) => `"${m}"`).join(', ')}`).join('; '), 'In Layout & media → Real web page, choose the line on the page itself (click its first and last word), or capture the page again.'));
  else if (assets.some((x) => x.kind === 'page_still')) out.push(check('pages.highlights', 'Video', 'Page highlights are on their pages', 'pass', 'Every highlighted line was found on its captured page.'));

  // Motion cards: every line fitted its card (one that did not is drawn smaller, or cut).
  const motionNotes = timings.motionNotes ?? [];
  if (motionNotes.length) out.push(check('motion.fit', 'Video', 'Motion cards fit their text', 'warn', motionNotes.map((n) => `${sceneLabel(timings, n.sceneId)}: ${n.notes.join('; ')}`).join(' · '), 'Shorten the line in Layout & media → Motion card (the preview shows the card), or show the point full screen.'));
  else if ((timings.scenes ?? []).some((x) => x.clip === 'motion')) out.push(check('motion.fit', 'Video', 'Motion cards fit their text', 'pass', 'Every line fitted its motion card.'));

  const voice = assets.find((x) => x.kind === 'tts_voice');
  const recNotes = timings.recordingNotes ?? [];
  const cutNotes = recNotes.filter((n) => /cut/.test(n.note));
  out.push(cutNotes.length
    ? check('demo.recording_fit', 'Video', 'Screen recordings fit their scenes', 'warn', cutNotes.map((n) => `${sceneLabel(timings, n.sceneId)}: ${n.note}`).join('; '), 'In the editor set the scene to "extend", or set a start time, or upload a shorter recording.')
    : check('demo.recording_fit', 'Video', 'Screen recordings fit their scenes', 'pass', recNotes.length ? recNotes.map((n) => `${sceneLabel(timings, n.sceneId)}: ${n.note}`).join('; ') : 'No screen recordings, or they fit.'));

  if (voice && settings.review?.acceptedVoices?.includes(voice.name)) out.push(check('assets.voice', 'Rights', 'Voice licence', 'pass', `${voice.name}: accepted by your standing decision (Setup → Publishing).`));
  else if (voice && voice.origin === 'kokoro') out.push(check('assets.voice', 'Rights', 'Voice licence', 'pass', `${voice.name} — Kokoro-82M is Apache-2.0 licensed (commercial use allowed); synthetic voice, not a real person.`));
  else if (voice && voice.origin === 'sapi') out.push(check('assets.voice', 'Rights', 'Voice licence', 'manual', 'Narration uses a built-in Windows voice. Review Microsoft\'s terms for commercial publishing, or upload your own narration.', 'Acknowledge to accept for this video.'));
  else if (voice && ['openai', 'elevenlabs', 'piper'].includes(voice.origin)) out.push(check('assets.voice', 'Rights', 'Voice licence and consent', 'manual', `${voice.name}: confirm the provider/model licence allows this use and, for any cloned voice, that consent is on file.`, 'Acknowledge after checking.'));
  else if (voice?.voice_source === 'stock') out.push(check('assets.voice', 'Rights', 'Voice licence', 'manual', `${voice.name}: a stock voice (${voice.license || 'no licence is written'}). Check that its terms allow this use.`, 'Acknowledge to accept for this video.'));
  else if (voice?.voice_source === 'own_clone' && voice.voice_consent !== true) out.push(check('assets.voice', 'Rights', 'Voice', 'warn', `${voice.name}: a clone of your voice, but this import does not say that you agreed to it.`, 'Look at the voice before you publish.'));
  else out.push(check('assets.voice', 'Rights', 'Voice', 'pass', voice ? voice.name : 'No narration voice recorded.'));

  // M5: moves effects warnings — surface any re-anchor skips or missing-spoken issues.
  const moveQcWarning = timings.moveQcWarning;
  if (typeof moveQcWarning === 'string' && moveQcWarning.length > 0) {
    out.push(check(
      'moves.warnings',
      'Effects',
      'Move effects placed correctly',
      'warn',
      moveQcWarning,
      'Open the Effects editor and check anchor words — some effects were skipped. Re-render or fix the anchors.',
    ));
  }

  return out;
}

export function summarise(checks) {
  if (checks.some((c) => c.status === 'fail')) return 'fail';
  if (checks.some((c) => c.status === 'warn' || c.status === 'manual')) return 'warn';
  return 'pass';
}
