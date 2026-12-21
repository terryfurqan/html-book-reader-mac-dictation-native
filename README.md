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

- **`Option + Space`** — Open Mini TTS Player & toggle Play / Pause.
- **`Option + B`** (or **`📌`**) — Pin current reading position manually.
- **`Option + Escape`** — Tracked as fallback when browser forwards it; selecting text (≥ 8 chars) also auto-records your TTS position.
- **Hover paragraph `▶`** — Start TTS from that exact paragraph.
- **Floating dock (bottom-right)**: `🔊` (TTS Player), `↩` (Jump to last marker), `📌` (Manual pin), `↑` (Top).

## Check Installed Indonesian Voices on macOS

```bash
say -v '?' | grep -i -E 'damayanti|id_ID|indones'
```

## License

MIT
