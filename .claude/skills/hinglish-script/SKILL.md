---
name: hinglish-script
description: Write or revise an @aipop_up script in natural spoken Hinglish (Roman script) — varied line lengths, closing verbs, "aap" address, one idea per scene, and verified source claims. Use when drafting scripts, fixing AI-sounding lines, or validating before recording.
---

# Spoken Hinglish Script Guide (@aipop_up)

Write lines that sound like one real Indian tech creator explaining something clearly to a friend — never an essay or translated template.

## 1. Voice, Address & Spoken Grammar
- **Roman script Hinglish:** Natural everyday mix of Hindi structure and plain tech English terms (`setting`, `prompt`, `bill`, `battery`, `button`).
- **One viewer, "aap" address:** Always address the viewer respectfully as **"aap"** (e.g., *"Aap yeh setting off kar do"*). Never use casual/plural greetings like `"dosto"`, `"hello guys"`, or channel intros.
- **End every spoken line on the verb:** Natural Hindi speech finishes on the verb (`...hai`, `...karo`, `...milega`, `...jaata hai`, `...lagta hai`). Never reorder clauses to mimic English syntax.
- **Vary sentence cadence:** Alternate short punchy beats with clear explanatory lines (avoid robotic uniform lengths; script QC checks sentence-length spread in `src/scripting/human-style.js` and `src/qc/human-writing.js`). Trim ideas, never cut words awkwardly mid-grammar.

## 2. Story Structure (5 Core Beats)
1. **Hook (0–3 s):** Open an honest loop from the viewer's real problem or a verified surprise (*"Aap bhi har mahine AI limit par ruk jaate ho?"*). No clickbait lies.
2. **Context (1–2 lines):** Why this matters in India / daily workflow right now.
3. **Proof / How-to:** One concrete step or number per scene. Prefer showing real settings/screens over reading text bullets (`src/scripting/fact-script.js`).
4. **Takeaway:** The clear condition, limit, or gotcha the viewer remembers.
5. **CTA:** Low-friction next action tied to the payoff (*"Yeh save karo, agle video mein iska setup dikhaunga."*).

## 3. Factual Integrity & AI-Tell Avoidance
- Every number, benchmark, price, or launch claim must trace directly to a verified entry in `claims` / `sources` (`src/scripting/fact-proof.js`). Unverified claims stay advice-only or get cut.
- Strip English filler transitions (`"Here's the twist"`, `"In today's fast-paced world"`, `"Game changer"`, `"Wait till the end"`).
- Avoid repeating the on-screen card verbatim; narration talks **about** what the viewer sees (`broll-shots`).

## 4. Check Before Saving or Recording
Run the local script checker on markdown packages (`## <scene title>` followed by `1. <line>`):
```powershell
node scripts/creator/script-check.mjs path/to/script.md
```
Inside the app, script quality checks (`src/qc/spoken.js`, `src/qc/script-quality.js`, `src/qc/human-writing.js`) also flag warnings automatically on **Videos → Script** (`#/videos/<id>` or `#/videos/<id>/tools?tab=script`).
