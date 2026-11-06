# Chapter brief: {{chapter}} ({{range}} s) of "{{title}}"

You write ONE chapter of the reel on the reel engine (kit v3 runner). Read `AUTHORING.md` and `README.md` in `reels/_kit3d/runner/` first, then the beats below.
Stay in your lane: write only `scenes/{{chapter}}-*.js` (+ `scenes/{{chapter}}-lib/`) and your working copy `reel.{{chapter}}.spec.json` (set its `scratch` to a folder of your own).

## Your beats (generated from timeline.json)
{{beats}}

## What good looks like (the bar; `node make.mjs <spec> --preview` measures it, `node lint-spec.mjs <spec> --strict --probe` checks it before any render)
- A primary mover the viewer reads on every beat (counter, bars, camera push on a lit prop, stamp, packets); a visible change at least every 1.5 s; beats 2.0-3.5 s.
- The payoff word / number said in the voice is IN the headline; a fact chip carries `at` = the time its number is said (never earlier); the source name is spoken -> it is in the headline.
- Entrances start 0.15-0.25 s before the spoken word, hold, settle. Never a global dim or flash (use `softPunch` on one prop). No prop reverses direction faster than 1.7 times a second (declare `punch` for a deliberate shake).
- Theme changes on a cut flip the whole frame: use `in: {type: "crossfade", dur: 0.2}` or declare `hard: true`. Hero band y 330-1200 is never empty at a beat start.
- Pose matches the words (count_N only when the beat says N). Every number on screen is in `research/sources.md` or `derived`.
- Pure in `t`; text >= 22 px; mark() every box. Start from `templates/scene.js` (already copied once per beat).

## Checks you paste the numbers of
1. `node lint-spec.mjs reel.{{chapter}}.spec.json --range {{range}} --strict --probe` -> 0 errors.
2. `node make.mjs reel.{{chapter}}.spec.json --preview --from {{from}} --to {{to}} --skip mux` -> every window GATE OK.
3. `node review.mjs <the preview mp4> reel.{{chapter}}.spec.json --out <dir>`: look at the flags, the beat strips and the 1:1 crops.

Report (<= 300 words): beats built and each one's primary mover, the numbers above, anything weak or unverified.
