// Transcript editor: modal with the clip, a waveform canvas with a live playhead, and word
// chips. Click a chip → seek; double-click → edit inline; Save → POST the updated transcript.
// Uses event delegation on the chips container so ~3 000 words stay fast.
//
// NOTE: no top-level static imports of browser modules (lib.js references document at module
// level). All browser-specific imports are dynamic and live inside async functions, which lets
// Node import this file in tests to reach the pure `withEditedWords` helper below.
//
// Styles live in css/studio.css (the page's CSP allows no inline style attributes).

// ---------- pure helper — importable in Node.js for tests ----------

/**
 * Return a new transcript where each word at the given numeric index has its `text` replaced by
 * the corresponding edit value. Times (start/end) and all other fields are left unchanged.
 * Empty or whitespace-only edits are silently ignored (keeps the original text).
 * Out-of-range indices are silently ignored.
 * Never mutates the original transcript (immutable pattern).
 *
 * @param {object} transcript  - { source, method?, clock?, words: [{text,start,end,est?},...] }
 * @param {object} edits       - { [wordIndex]: newText }
 * @returns {object}           - a new transcript with only the requested text fields changed
 */
export function withEditedWords(transcript, edits) {
  const words = transcript.words.map((w, i) => {
    const edited = Object.prototype.hasOwnProperty.call(edits, i) ? edits[i] : undefined;
    // Ignore absent, empty, or whitespace-only edits — the schema rejects empty text anyway.
    if (edited === undefined || edited === null || !String(edited).trim()) return { ...w };
    return { ...w, text: String(edited).trim() };
  });
  return { ...transcript, words };
}

// ---------- browser-only UI ----------

/**
 * Open the word-level transcript editor for `asset`.
 * `asset` must have: { id, kind, url, meta_json } where meta_json may be a JSON string or object.
 * Returns the modal close function.
 */
export async function openTranscriptEditor(asset) {
  // Dynamic import: keeps document/fetch out of Node's evaluation path.
  const { html, modal, api, act, toast } = await import('../lib.js');

  // Parse the transcript from the asset (meta_json is a raw JSON string from the server).
  let meta = {};
  try {
    meta = typeof asset.meta_json === 'string'
      ? JSON.parse(asset.meta_json || '{}')
      : (asset.meta_json ?? {});
  } catch {
    meta = {};
  }
  // What was saved last: a second Save in this window builds on it, never on the transcript it opened with.
  let saved = meta.transcript ?? null;
  const words = saved?.words ?? [];

  // Waveform peaks: the words stay editable without them, and the note says why it is missing.
  let waveformData = { peaks: [], duration: 0 };
  let waveNote = '';
  try {
    waveformData = await api('GET', `/api/assets/${asset.id}/waveform`);
  } catch (err) {
    waveNote = `Waveform not shown: ${err.message}`;
  }

  const isAudio = asset.kind === 'audio_narration';
  const mediaUrl = asset.url ?? '';

  const close = modal('Fix transcript', html`
    <p class="small muted">Click a word to hear it. Double-click to correct the spelling. "Save" posts only what changed.</p>
    <div class="transcript-media">
      ${isAudio
        ? html`<audio id="te-media" src="${mediaUrl}" controls></audio>`
        : html`<video id="te-media" src="${mediaUrl}" controls></video>`
      }
    </div>
    <canvas id="te-wave" class="te-wave" height="48" title="Click to seek"></canvas>
    <div id="te-chips" class="te-chips">
      ${words.length === 0
        ? html`<span class="small muted te-empty">No transcript yet: one is made when the clip is transcribed.</span>`
        : words.map((w, i) => html`<span class="te-chip" data-idx="${i}" data-start="${w.start}" data-end="${w.end}" title="${w.start.toFixed(2)}s – ${w.end.toFixed(2)}s">${w.text}</span>`)
      }
    </div>
    <div class="row te-actions">
      <button class="btn primary" id="te-save" type="button" ${words.length === 0 ? 'disabled' : ''}>Save</button>
      <span id="te-info" class="small muted">${waveNote}</span>
    </div>`.toString(),
    {
      wide: true,
      onMount: (root) => {
        const media  = root.querySelector('#te-media');
        const canvas = root.querySelector('#te-wave');
        const chips  = root.querySelector('#te-chips');
        const saveBtn = root.querySelector('#te-save');
        const info    = root.querySelector('#te-info');

        // -- waveform drawing (colours from the page's theme) ------------------------
        const ctx2d = canvas.getContext('2d');
        const peaks = waveformData.peaks ?? [];
        const theme = getComputedStyle(canvas);
        const barColour = theme.getPropertyValue('--series').trim() || getComputedStyle(document.documentElement).getPropertyValue('--series').trim();
        const headColour = theme.getPropertyValue('--bad').trim() || getComputedStyle(document.documentElement).getPropertyValue('--bad').trim();
        // The clip's own length once it is known (also when the waveform could not be read).
        const total = () => (media && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : Math.max(waveformData.duration ?? 0, 0.001));

        function drawWave(playFrac) {
          // Sync canvas pixel width to its CSS width on every paint to stay sharp.
          const W = canvas.clientWidth || 600;
          const H = canvas.height;
          if (canvas.width !== W) canvas.width = W;
          ctx2d.clearRect(0, 0, W, H);

          if (peaks.length > 0) {
            const barW = W / peaks.length;
            ctx2d.fillStyle = barColour;
            for (let i = 0; i < peaks.length; i++) {
              const h = Math.max(1, peaks[i] * (H - 4));
              ctx2d.fillRect(
                Math.floor(i * barW),
                Math.floor((H - h) / 2),
                Math.max(1, Math.ceil(barW) - 1),
                h,
              );
            }
          }

          // Playhead: a bright vertical bar.
          if (playFrac >= 0) {
            ctx2d.fillStyle = headColour;
            ctx2d.fillRect(Math.floor(playFrac * W), 0, 2, H);
          }
        }
        drawWave(-1);

        // Seek when the user clicks the canvas.
        canvas.addEventListener('click', (e) => {
          if (!media) return;
          media.currentTime = (e.offsetX / (canvas.clientWidth || 1)) * total();
        });

        // Follow playback: the playhead, and the word being said (only the two chips that change are touched).
        let nowChip = null;
        if (media) {
          media.addEventListener('timeupdate', () => {
            const t = media.currentTime;
            drawWave(t / total());
            const i = words.findIndex((w) => t >= w.start && t < w.end);
            const chip = i >= 0 ? chips.querySelector(`.te-chip[data-idx="${i}"]`) : null;
            if (chip === nowChip) return;
            nowChip?.classList.remove('te-now');
            chip?.classList.add('te-now');
            nowChip = chip;
          });
        }

        // -- chip interaction (event delegation) -------------------------------------
        // Only the words changed since the last save: { wordIndex: newText }.
        let edits = {};

        // Single click → seek to the word's start time.
        chips.addEventListener('click', (e) => {
          const chip = e.target.closest('.te-chip');
          if (!chip || !media || chip.querySelector('input')) return;
          media.currentTime = parseFloat(chip.dataset.start ?? 0);
          media.play().catch(() => {});
        });

        // Double-click → inline text edit for that word.
        chips.addEventListener('dblclick', (e) => {
          const chip = e.target.closest('.te-chip');
          if (!chip || chip.querySelector('input')) return;
          e.preventDefault();

          const idx = Number(chip.dataset.idx);
          const currentText = chip.textContent.trim();

          // Swap chip text for a small inline input (styled by .te-chip input).
          const input = document.createElement('input');
          input.type = 'text';
          input.value = currentText;
          input.setAttribute('aria-label', `Edit word ${idx + 1}`);
          chip.textContent = '';
          chip.appendChild(input);
          input.focus();
          input.select();

          const commit = () => {
            const val = input.value.trim();
            const savedText = saved.words[idx]?.text ?? currentText;
            const count = () => {
              const n = Object.keys(edits).length;
              info.textContent = n ? `${n} change(s) not saved yet` : '';
            };
            if (!val) {
              // An empty word is not saved: the chip stays as it was before this edit.
              chip.textContent = currentText;
            } else if (val !== savedText) {
              edits = { ...edits, [idx]: val };
              chip.textContent = val;
              chip.classList.add('te-edited');
              count();
            } else {
              // Back to the saved text: no longer a change.
              const { [idx]: _dropped, ...rest } = edits;
              edits = rest;
              chip.textContent = savedText;
              chip.classList.remove('te-edited');
              count();
            }
          };
          input.addEventListener('blur', commit, { once: true });
          input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter')  { ev.preventDefault(); input.blur(); }
            // Escape cancels this word's edit; preventDefault keeps the window open (modal() skips a handled key).
            if (ev.key === 'Escape') { ev.preventDefault(); input.value = currentText; input.blur(); }
          });
        });

        // -- save --------------------------------------------------------------------
        saveBtn.addEventListener('click', () => act(saveBtn, async () => {
          const changedCount = Object.keys(edits).length;
          if (changedCount === 0) {
            info.textContent = 'No changes yet: double-click a word to correct it.';
            return;
          }
          // Build the updated transcript on the last saved one (immutable, no DOM).
          const updated = withEditedWords(saved, edits);
          const result = await api('POST', `/api/assets/${asset.id}/transcript`, updated);
          saved = updated;
          edits = {};
          chips.querySelectorAll('.te-edited').forEach((c) => c.classList.remove('te-edited'));
          const msg = `Saved (${changedCount} word${changedCount > 1 ? 's' : ''})${result.rendering ? ': the video is being made again with it' : ''}.`;
          info.textContent = msg;
          toast(msg, 'good');
        }, null));
      },
    }
  );
  return close;
}
