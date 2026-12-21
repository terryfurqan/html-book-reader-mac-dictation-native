# HTML Book Reader — Native macOS TTS & Progress Tracker

Zero-dependency, **0 MB audio** drop-in script (`reader_tracker.js`) for long-scroll HTML books. It adds:

- **Native macOS TTS (`Web Speech API`)** — uses built-in system voices directly (no MP3 generation, works offline), automatically prioritizing **`Damayanti (Enhanced)` → `Damayanti` → any `id` voice** at default **`1.15x`** speed.
- **Universal Running Word Highlight** — highlights both the active sentence (`.rt-w-chunk`) and the active word (`.rt-w-active`) using temporary `<span class="rt-w">` wrapping (cleanly unwrapped on pause/stop/paragraph change).
- **Per-Paragraph & Continuous Modes** — hover any paragraph to click `▶` to read from there, toggle **Kontinu** vs **1 Paragraf**, or jump **Dari Awal**.
- **Reading Progress Tracker + Option 1 Resume Banner** — automatically tracks text selections (for macOS `Option + Escape` Spoken Content), passive scroll position, manual pins (`Option + B` / `📌`), and shows a non-intrusive **Lanjut Baca** + **Lanjut & Play** banner when reopened.
- **Automatic Theme Matching** — adapts to **Sepia / Light / Dark** via CSS custom properties and hides all controls when printing.

## Files

| File | Purpose |
| --- | --- |
| `reader_tracker.js` | Core drop-in script (tracker + Mini TTS Player + running highlight). |
| `reader_template.html` | Minimal standalone **1-chapter example** demonstrating the exact HTML/CSS contract. |
| `reader_tracker_bilingual.js` | Bilingual 1:1 TTS drop-in script (**ID | EN** separate voices, rates, per-paragraph play buttons, strict mutual exclusion). |
| `bilingual_template.html` | Minimal standalone **bilingual 1:1 template** with `Indonesia` / `Bandingkan (ID | EN)` / `English` view toggle. |
| `AGENTS.md` | Architecture notes, DOM contract, gotchas, and reusable prompt for LLMs/coding agents. |

## Quick Start

1. Copy `reader_tracker.js` next to your book's HTML file(s).
2. Add one line right before `</body>`:

```html
<script src="reader_tracker.js" defer></script>
</body>
```

3. Open `reader_template.html` in Chrome, Brave, Arc, or Edge (Chromium recommended for reliable `localStorage` persistence on `file://`).

## Shortcuts & Controls

- **`A`** — Step back 1 paragraph (opens Mini TTS Player if closed).
- **`S`** — Start / Pause TTS (opens Mini TTS Player if closed).
- **`D`** — Stop TTS.
- **`F`** — Step forward 1 paragraph (opens Mini TTS Player if closed).
- **`+` / `=`** (or **`Numpad +`**) — Increase speed to the next preset (`0.8x` → `1.75x`).
- **`-` / `_`** (or **`Numpad -`**) — Decrease speed to the previous preset (`0.8x` → `1.75x`).
- *Single-key TTS hotkeys are automatically disabled while focused in `<input>`, `<textarea>`, `<select>`, or `contenteditable` elements, and whenever `⌘` (`Meta`), `Ctrl`, or `Option` (`Alt`) is held.*
- **`Option + Space`** — Open Mini TTS Player & toggle Play / Pause.
- **`Option + B`** (or **`📌`**) — Pin current reading position manually.
- **`Option + Escape`** — Tracked as fallback when browser forwards it; selecting text (≥ 8 chars) also auto-records your TTS position.
- **Hover paragraph `▶`** — Start TTS from that exact paragraph.
- **Floating dock (bottom-right)**: `🔊` (TTS Player), `↩` (Jump to last marker), `📌` (Manual pin), `↑` (Top).

## Cross-OS Support (macOS, Windows, Linux)

`reader_tracker.js` works across operating systems with automatic voice selection and zero audio files written to disk:

1. **macOS (native, zero-daemon):** If `speechSynthesis.getVoices()` provides `Damayanti (Enhanced)` or `Damayanti`, `reader_tracker.js` uses native Web Speech API directly and **never** contacts the local daemon.
2. **Windows & Linux (local Damayanti streaming daemon):** If native `Damayanti` is unavailable, `reader_tracker.js` silently probes `http://127.0.0.1:59125/health` (override via `window.RT_DAMAYANTI_DAEMON_URL`). When [`damayanti-tts-linux`](https://github.com/terryfurqan/damayanti-tts-linux) daemon is running (native Python 64-bit on Windows, or Wine on Linux), PCM 22050 Hz 16-bit mono audio streams over WebSocket into **Web Audio API** (`AudioContext`) and `.rt-w-chunk` / `.rt-w-active` highlights sync strictly to Vocalizer `VE_MRK_WORD` timestamps (`cntDestPos` → `AudioContext.currentTime`).
3. **Graceful fallback:** If neither native `Damayanti` nor the local daemon is available, playback falls back cleanly to whichever Web Speech API voice the browser provides (no errors or freezes).

Override daemon URL before loading `reader_tracker.js` if using a custom port:

```html
<script>window.RT_DAMAYANTI_DAEMON_URL = "http://127.0.0.1:59125";</script>
<script src="reader_tracker.js" defer></script>
```

## Check Installed Indonesian Voices on macOS

```bash
say -v '?' | grep -i -E 'damayanti|id_ID|indones'
```

## Bilingual 1:1 Mode (`ID | EN`)

For side-by-side translation readers, load `reader_tracker_bilingual.js` instead of `reader_tracker.js` (see `bilingual_template.html` for the exact DOM contract):

- **View Toggle**: Switch between `🇮🇩 Indonesia`, `⚖️ Bandingkan (ID | EN)` (Indonesia left, original English right), and `🇬🇧 English` via `data-view="id|compare|en"` on `<html>`.
- **Dual-Channel Mutually Exclusive TTS**: Each language has its own per-paragraph `▶` button, dock button (`🇮🇩 TTS ID` / `🇬🇧 TTS EN`), voice picker (ID prioritizes `Damayanti (Enhanced)`, EN prioritizes `Samantha`/`Daniel`/`Alex`/Enhanced), and speed (`rateId` / `rateEn`). Starting one language automatically cancels and cleans up the other—both never overlap.
- **Bilingual Hotkeys**: `1` (Play/Pause ID), `2` (Play/Pause EN), `S` (Play/Pause active channel), `D` (Stop), `A`/`F` (Prev/Next paragraph in active channel).

## License

MIT
