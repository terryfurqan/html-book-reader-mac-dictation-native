# AGENTS.md — Guide for LLMs & Coding Agents

Use this file when building a new HTML book reader with native macOS TTS, running word highlight, and reading-progress tracking, or when integrating `reader_tracker.js` into an existing multi-chapter HTML book.

## 1. Core Architecture

- **Single zero-dependency classic script**: `reader_tracker.js` (wrapped in an IIFE, NO ES module imports, so it works reliably over `file://`).
- **Integration**: Add `<script src="reader_tracker.js" defer></script>` right before `</body>` in every chapter/part HTML file.
- **Storage keys** (per browser origin / `file://` path):
  - Reading progress per file: `sdk_reader_progress_v1::<filename>` storing `{ pin, lastScroll }`.
  - Global TTS preferences: `sdk_reader_tts_prefs_v2` storing `{ voiceName, rate: 1.15, continuous: true }`.
  - If adapting this for a separate book series, change `STORAGE_PREFIX` and `TTS_PREFS_KEY` so progress/prefs do not collide.

## 2. Required HTML Contract

`reader_tracker.js` expects the following DOM structure (see `reader_template.html` for a working 1-chapter example):

```html
<html lang="id" data-theme="sepia"> <!-- supports sepia | light | dark -->
...
<article class="chapter" id="bab-1" data-chapter="1">
  <header class="chapter-header">
    <h2 class="ch-title">Chapter Title</h2>
  </header>
  <section class="prose">
    <h3>Section Heading</h3>
    <p>Paragraph text with optional footnote.<a class="fn-ref" href="#fn-1-1">1</a></p>
    <blockquote>Quoted passage.</blockquote>
  </section>
</article>
...
<script src="reader_tracker.js" defer></script>
</body>
```

- **Indexed readable blocks**: `article.chapter p, article.chapter blockquote, article.chapter h2, article.chapter h3`.
- **Automatically skipped by TTS & snippets**: `a.fn-ref, sup, .rt-para-play, [data-rt-ui]`.
- **Chapter metadata**: `article.chapter[data-chapter]` and `.ch-title` populate the resume banner, toast, and player status bar.

## 3. Required CSS Custom Properties (Theme Matching)

All injected UI (resume banner, dock, Mini TTS Player, toast, markers, word highlights) reads these CSS variables with sensible fallbacks:

- `--bg-card`, `--bg-elev`, `--border`, `--text`, `--text-muted`, `--text-dim`, `--accent`, `--accent-soft`, `--shadow`.

Define them on `:root` (default sepia) and override under `[data-theme="light"]` and `[data-theme="dark"]`.

## 4. Key Engineering Decisions (Do NOT Regress)

1. **Why temporary `<span class="rt-w">` wrapping instead of `CSS Custom Highlight API` (`::highlight`)**:
   - `CSS.highlights` failed to render word-by-word highlights consistently in the user's browser environment.
   - Wrapping **only the currently spoken paragraph** in `<span class="rt-w">` and unwrapping via `normalize()` on pause/stop/paragraph change works universally in every browser while preserving `<strong>`, `<em>`, and links.
2. **Why hybrid adaptive word-pacing + `onboundary` whole-word snap**:
   - On macOS, Vocalizer **`Damayanti (Enhanced)`** (`id_ID`) does NOT emit `SpeechSynthesisUtterance.onboundary` for every Indonesian word — it sometimes fires only on foreign/unusual words (and can land mid-word, e.g., `"joser"` inside `"Djoser"`).
   - Solution: drive `.rt-w-active` with a 50ms weighted pacing timer (`calcWordWeight` for word length + punctuation pauses `,`, `;`, `:`, `—`, `.`, `!`, `?`), snap to the **whole word** whenever `onboundary` fires, and self-calibrate `msPerWeightBase` using EMA on `utter.onend` (clamped `[35, 130]`).
3. **Why `cancel()` + resume instead of `speechSynthesis.pause()`**:
   - macOS Chrome/Safari `speechSynthesis.pause()`/`resume()` can hang or drop callbacks.
   - Instead, pause increments `playSessionId`, calls `synth.cancel()`, unwraps spans, and saves `(currentBlockIdx, currentChunkIdx)`. Resume re-wraps and speaks from that exact chunk.
4. **Why chunking at `MAX_CHUNK_LEN = 220`**:
   - Prevents Chromium's ~15-second `speechSynthesis` stall bug on long paragraphs.
5. **Default speed & voice priority**:
   - Default `rate = 1.15`.
   - Voice priority: saved `voiceName` → `Damayanti (Enhanced)` → `Damayanti` → any `id` voice → system default.
6. **Single-key TTS hotkeys & shared `RATE_PRESETS`**:
   - Presets `[0.8, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75]` live in one shared constant `RATE_PRESETS` used by both the `rateSelect` dropdown and the speed hotkeys (`changeRateStep`).
   - Modifier-free hotkeys (`A` = prev paragraph, `S` = play/pause, `D` = stop, `F` = next paragraph, `+`/`=`/`NumpadAdd` = faster, `-`/`_`/`NumpadSubtract` = slower) must ignore events when `Meta`, `Ctrl`, or `Alt` is held, or when focus/`e.target` is inside `<input>`, `<textarea>`, `<select>`, or `contenteditable`. `A`/`S`/`F` open the player if closed and skip `e.repeat`; speed changes save to `localStorage`, update `rateSelect`, show a toast, and restart from `(currentBlockIdx, currentChunkIdx)` when currently playing.

## 5. Verification

```bash
node --check reader_tracker.js
```

## 6. Reusable Prompt Template for New Books

> Build a long-scroll HTML book reader using `reader_template.html` and `reader_tracker.js` from `html-book-reader-mac-dictation-native`. Keep the required DOM contract (`article.chapter[data-chapter]`, `.ch-title`, `a.fn-ref` for footnotes) and CSS variables (`sepia`/`light`/`dark`), then append `<script src="reader_tracker.js" defer></script>` right before `</body>`. Verify with `node --check reader_tracker.js`.
