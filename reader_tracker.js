(() => {
  "use strict";

  const STORAGE_PREFIX = "sdk_reader_progress_v1::";
  const TTS_PREFS_KEY = "sdk_reader_tts_prefs_v2";

  const fileKey = (() => {
    try {
      const path = decodeURIComponent(window.location.pathname || "");
      const name = path.split("/").pop() || "index.html";
      return STORAGE_PREFIX + name;
    } catch (_) {
      return STORAGE_PREFIX + (window.location.pathname || "index.html");
    }
  })();

  const MIN_SCROLL_SAVE = 120;
  const MIN_SELECTION_LEN = 8;
  const DIFF_THRESHOLD_PX = 600;
  const SELECTION_DEBOUNCE_MS = 350;
  const SCROLL_DEBOUNCE_MS = 500;
  const TOAST_DURATION_MS = 2400;
  const MAX_CHUNK_LEN = 220;
  const DEFAULT_DAEMON_URL = "http://127.0.0.1:59125";
  const DAEMON_VOICE_ID = "__rt_damayanti_local__";
  const DAEMON_HEALTH_TIMEOUT_MS = 850;
  const DAEMON_REPROBE_COOLDOWN_MS = 3000;
  const DAEMON_PCM_FRAME_HEADER_BYTES = 12;
  const DAEMON_HIGHLIGHT_LOOKAHEAD_SEC = 0.015;

  const hasSpeech =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function";
  const synth = hasSpeech ? window.speechSynthesis : null;
  const hasWebAudio =
    typeof window !== "undefined" &&
    (typeof window.AudioContext === "function" ||
      typeof window.webkitAudioContext === "function");
  const hasWebSocket =
    typeof window !== "undefined" && typeof window.WebSocket === "function";
  const hasFetch =
    typeof window !== "undefined" && typeof window.fetch === "function";
  const hasDaemonCapability = hasWebAudio && hasWebSocket && hasFetch;
  const hasTts = hasSpeech || hasDaemonCapability;

  // --- Storage helpers ---
  function loadState() {
    try {
      const raw = window.localStorage.getItem(fileKey);
      if (!raw) return { pin: null, lastScroll: null };
      const parsed = JSON.parse(raw);
      return {
        pin: parsed && typeof parsed === "object" && parsed.pin ? parsed.pin : null,
        lastScroll:
          parsed && typeof parsed === "object" && parsed.lastScroll
            ? parsed.lastScroll
            : null,
      };
    } catch (_) {
      return { pin: null, lastScroll: null };
    }
  }

  function saveState(nextState) {
    state = nextState;
    try {
      window.localStorage.setItem(fileKey, JSON.stringify(state));
    } catch (_) {
      // Ignore quota / privacy mode errors gracefully.
    }
    updateJumpButton();
  }

  function loadTtsPrefs() {
    const defaults = { voiceName: "", rate: 1.15, continuous: true };
    try {
      const raw = window.localStorage.getItem(TTS_PREFS_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return defaults;
      const rate = Number(parsed.rate);
      return {
        voiceName: typeof parsed.voiceName === "string" ? parsed.voiceName : "",
        rate: Number.isFinite(rate) && rate >= 0.5 && rate <= 2.5 ? rate : 1.15,
        continuous:
          typeof parsed.continuous === "boolean" ? parsed.continuous : true,
      };
    } catch (_) {
      return defaults;
    }
  }

  const RATE_PRESETS = [0.8, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75];

  function saveTtsPrefs() {
    try {
      window.localStorage.setItem(TTS_PREFS_KEY, JSON.stringify(ttsPrefs));
    } catch (_) {
      // Ignore storage errors.
    }
  }

  let state = loadState();
  let ttsPrefs = loadTtsPrefs();

  // --- Inject styles ---
  function injectStyles() {
    if (document.getElementById("rt-styles")) return;
    const style = document.createElement("style");
    style.id = "rt-styles";
    style.textContent = `
      .rt-readable {
        position: relative;
      }
      .rt-para-play {
        position: absolute;
        left: -30px;
        top: 3px;
        width: 22px;
        height: 22px;
        border-radius: 999px;
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-card, #fcf9f2);
        color: var(--accent, #b45309);
        font-size: 9px;
        line-height: 1;
        padding: 0 0 0 1px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        opacity: 0;
        transition: opacity 0.16s ease, transform 0.16s ease, background 0.16s ease, border-color 0.16s ease;
        user-select: none;
        -webkit-user-select: none;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
        z-index: 5;
      }
      .rt-readable:hover .rt-para-play,
      .rt-readable:focus-within .rt-para-play,
      .rt-para-play:focus-visible,
      .rt-speaking .rt-para-play {
        opacity: 0.92;
      }
      .rt-para-play:hover {
        opacity: 1;
        transform: scale(1.1);
        border-color: var(--accent, #b45309);
        background: var(--accent, #b45309);
        color: #ffffff;
      }
      .rt-last-marker .rt-para-play {
        left: -34px;
        top: 8px;
      }

      .rt-last-marker {
        position: relative;
        border-left: 3px solid var(--accent, #b45309) !important;
        background: var(--accent-soft, rgba(180, 83, 9, 0.12)) !important;
        border-radius: 6px;
        padding: 6px 10px;
        margin-left: -13px;
        transition: background 0.25s ease, box-shadow 0.25s ease;
      }
      .rt-last-marker::before {
        content: attr(data-rt-badge);
        display: block;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.02em;
        color: var(--accent, #b45309);
        margin-bottom: 4px;
        line-height: 1.25;
        user-select: none;
        -webkit-user-select: none;
        pointer-events: none;
      }

      .rt-w {
        border-radius: 3px;
        transition: background-color 0.08s linear, color 0.08s linear;
      }
      .rt-w-chunk {
        background-color: var(--accent-soft, rgba(180, 83, 9, 0.14));
      }
      .rt-w-active {
        background-color: var(--accent, #b45309) !important;
        color: #ffffff !important;
        padding: 0 2px;
        margin: 0 -2px;
      }
      [data-theme="dark"] .rt-w-active {
        color: #0c1017 !important;
      }

      .rt-speaking {
        position: relative;
        border-left: 3px solid var(--accent, #b45309) !important;
        background: transparent !important;
        box-shadow: 0 0 0 1px var(--accent-soft, rgba(180, 83, 9, 0.18));
        border-radius: 6px;
        padding: 6px 10px;
        margin-left: -13px;
      }
      .rt-speaking .rt-para-play {
        background: var(--accent, #b45309);
        border-color: var(--accent, #b45309);
        color: #ffffff;
      }

      @keyframes rtPulse {
        0% { box-shadow: 0 0 0 0 var(--accent-soft, rgba(180, 83, 9, 0.35)); }
        50% { box-shadow: 0 0 0 8px rgba(180, 83, 9, 0.08); }
        100% { box-shadow: 0 0 0 0 rgba(180, 83, 9, 0); }
      }
      .rt-pulse {
        animation: rtPulse 1.1s ease-out 2;
      }

      /* Floating Dock above .to-top */
      .rt-dock {
        position: fixed;
        right: 22px;
        bottom: 72px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        z-index: 50;
      }
      .rt-dock-btn {
        width: 40px;
        height: 40px;
        border-radius: 999px;
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-card, #fcf9f2);
        color: var(--text, #272019);
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        box-shadow: var(--shadow, 0 8px 28px rgba(39, 32, 25, 0.08));
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: opacity 0.2s, transform 0.2s, border-color 0.2s, background 0.2s, color 0.2s;
      }
      .rt-dock-btn:hover {
        transform: translateY(-2px);
        border-color: var(--accent, #b45309);
      }
      .rt-dock-btn:active {
        transform: translateY(0);
      }
      .rt-dock-btn.active {
        background: var(--accent, #b45309);
        border-color: var(--accent, #b45309);
        color: #ffffff;
      }
      .rt-dock-btn.rt-hidden {
        display: none;
      }

      /* Non-intrusive Resume Banner (Option 1) */
      .rt-banner {
        position: fixed;
        bottom: 22px;
        left: 50%;
        transform: translateX(-50%) translateY(16px);
        z-index: 90;
        max-width: 580px;
        width: calc(100% - 32px);
        background: var(--bg-card, #fcf9f2);
        border: 1px solid var(--border, #d7cab4);
        border-left: 4px solid var(--accent, #b45309);
        border-radius: 12px;
        box-shadow: var(--shadow, 0 8px 28px rgba(39, 32, 25, 0.14));
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        color: var(--text, #272019);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.22s ease, transform 0.22s ease;
      }
      .rt-banner.show {
        opacity: 1;
        pointer-events: auto;
        transform: translateX(-50%) translateY(0);
      }
      .rt-banner-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
      }
      .rt-banner-meta {
        font-size: 12px;
        font-weight: 700;
        color: var(--accent, #b45309);
        line-height: 1.3;
      }
      .rt-banner-meta span {
        font-weight: 500;
        color: var(--text-muted, #625444);
      }
      .rt-banner-snippet {
        font-size: 12.5px;
        color: var(--text-muted, #625444);
        line-height: 1.4;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 2px;
      }
      .rt-banner-close {
        border: none;
        background: transparent;
        color: var(--text-dim, #887864);
        font-size: 16px;
        line-height: 1;
        padding: 2px 6px;
        cursor: pointer;
        border-radius: 6px;
        flex-shrink: 0;
      }
      .rt-banner-close:hover {
        color: var(--text, #272019);
        background: var(--accent-soft, rgba(180, 83, 9, 0.12));
      }
      .rt-banner-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
      }
      .rt-btn-primary {
        border: none;
        background: var(--accent, #b45309);
        color: #ffffff;
        font-size: 12.5px;
        font-weight: 600;
        padding: 6px 12px;
        border-radius: 8px;
        cursor: pointer;
        transition: filter 0.15s ease;
      }
      .rt-btn-primary:hover {
        filter: brightness(1.08);
      }
      .rt-btn-secondary {
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-elev, #efe7d8);
        color: var(--text, #272019);
        font-size: 12px;
        font-weight: 600;
        padding: 5px 10px;
        border-radius: 8px;
        cursor: pointer;
        transition: border-color 0.15s ease;
      }
      .rt-btn-secondary:hover {
        border-color: var(--accent, #b45309);
      }

      /* Floating Mini TTS Player Bar */
      .rt-player {
        position: fixed;
        bottom: 22px;
        left: 50%;
        transform: translateX(-50%) translateY(18px);
        z-index: 92;
        max-width: 640px;
        width: calc(100% - 32px);
        background: var(--bg-card, #fcf9f2);
        border: 1px solid var(--border, #d7cab4);
        border-top: 3px solid var(--accent, #b45309);
        border-radius: 14px;
        box-shadow: var(--shadow, 0 10px 30px rgba(39, 32, 25, 0.18));
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        color: var(--text, #272019);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease, transform 0.2s ease;
        user-select: none;
        -webkit-user-select: none;
      }
      .rt-player.show {
        opacity: 1;
        pointer-events: auto;
        transform: translateX(-50%) translateY(0);
      }
      .rt-player-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .rt-player-meta {
        justify-content: space-between;
        font-size: 11.5px;
        color: var(--text-muted, #625444);
        gap: 8px;
      }
      .rt-player-status {
        font-weight: 600;
        color: var(--text, #272019);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 240px;
        flex: 1 1 140px;
      }
      .rt-ctrl-btn {
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-elev, #efe7d8);
        color: var(--text, #272019);
        border-radius: 8px;
        height: 32px;
        min-width: 32px;
        padding: 0 8px;
        font-size: 13px;
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        cursor: pointer;
        transition: border-color 0.15s ease, background 0.15s ease, filter 0.15s ease;
      }
      .rt-ctrl-btn:hover {
        border-color: var(--accent, #b45309);
      }
      .rt-ctrl-btn.primary {
        background: var(--accent, #b45309);
        border-color: var(--accent, #b45309);
        color: #ffffff;
        min-width: 40px;
        font-size: 14px;
      }
      .rt-ctrl-btn.primary:hover {
        filter: brightness(1.08);
      }
      .rt-ctrl-btn.mode-btn {
        font-size: 12px;
        padding: 0 9px;
      }
      .rt-ctrl-btn.close-btn {
        margin-left: auto;
        background: transparent;
        border-color: transparent;
        color: var(--text-dim, #887864);
        font-size: 15px;
      }
      .rt-ctrl-btn.close-btn:hover {
        color: var(--text, #272019);
        background: var(--accent-soft, rgba(180, 83, 9, 0.12));
        border-color: transparent;
      }
      .rt-mini-btn {
        border: 1px solid var(--border, #d7cab4);
        background: transparent;
        color: var(--text-muted, #625444);
        border-radius: 6px;
        padding: 3px 8px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        transition: border-color 0.15s ease, color 0.15s ease;
      }
      .rt-mini-btn:hover {
        border-color: var(--accent, #b45309);
        color: var(--accent, #b45309);
      }
      .rt-select {
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-elev, #efe7d8);
        color: var(--text, #272019);
        border-radius: 8px;
        height: 32px;
        padding: 0 6px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .rt-select.voice-select {
        height: 24px;
        font-size: 11px;
        font-weight: 500;
        max-width: 195px;
        border-radius: 6px;
      }

      /* Non-blocking Toast */
      .rt-toast {
        position: fixed;
        left: 22px;
        bottom: 22px;
        z-index: 95;
        pointer-events: none;
        background: var(--bg-card, #fcf9f2);
        border: 1px solid var(--border, #d7cab4);
        border-left: 3px solid var(--accent, #b45309);
        color: var(--text, #272019);
        font-size: 12.5px;
        font-weight: 600;
        padding: 8px 12px;
        border-radius: 999px;
        box-shadow: var(--shadow, 0 8px 28px rgba(39, 32, 25, 0.12));
        opacity: 0;
        transform: translateY(8px);
        transition: opacity 0.2s ease, transform 0.2s ease;
        max-width: calc(100vw - 96px);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .rt-toast.show {
        opacity: 1;
        transform: translateY(0);
      }

      @media (max-width: 960px) {
        .rt-para-play {
          left: -20px;
          width: 18px;
          height: 18px;
          font-size: 8px;
        }
        .rt-last-marker .rt-para-play {
          left: -22px;
        }
      }
      @media (max-width: 640px) {
        .rt-banner,
        .rt-player {
          bottom: 14px;
          width: calc(100% - 24px);
          padding: 10px 11px;
        }
        .rt-dock {
          right: 14px;
          bottom: 66px;
        }
        .rt-toast {
          left: 14px;
          bottom: 14px;
          font-size: 12px;
        }
        .rt-select.voice-select {
          max-width: 150px;
        }
        .rt-para-play {
          display: none;
        }
      }
      @media print {
        .rt-banner, .rt-player, .rt-dock, .rt-toast, .rt-para-play {
          display: none !important;
        }
        .rt-last-marker,
        .rt-speaking {
          border-left: none !important;
          background: transparent !important;
          box-shadow: none !important;
          padding: 0 !important;
          margin-left: 0 !important;
        }
        .rt-last-marker::before {
          display: none !important;
        }
        .rt-w-chunk,
        .rt-w-active {
          background: transparent !important;
          color: inherit !important;
          padding: 0 !important;
          margin: 0 !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  // --- Index readable blocks inside article.chapter ---
  const blockSelector =
    "article.chapter p, article.chapter blockquote, article.chapter h2, article.chapter h3";
  let blocks = [];

  function indexBlocks() {
    blocks = Array.from(document.querySelectorAll(blockSelector));
    blocks.forEach((el, idx) => {
      el.dataset.rtIdx = String(idx);
      el.classList.add("rt-readable");

      if (hasTts && !el.querySelector(".rt-para-play")) {
        const playBtn = document.createElement("button");
        playBtn.type = "button";
        playBtn.className = "rt-para-play";
        playBtn.textContent = "▶";
        playBtn.title = "Bacakan dari paragraf ini";
        playBtn.setAttribute("aria-label", "Bacakan dari paragraf ini");
        playBtn.setAttribute("data-rt-ui", "1");
        playBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          showPlayer();
          startFromBlock(idx, 0);
        });
        el.appendChild(playBtn);
      }
    });
  }

  function getDocScrollPct() {
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    if (max <= 0) return 0;
    const pct = (window.scrollY / max) * 100;
    return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
  }

  function getSpeakableText(el) {
    if (!el) return "";
    const clone = el.cloneNode(true);
    clone
      .querySelectorAll("a.fn-ref, sup, .rt-para-play, [data-rt-ui]")
      .forEach((n) => n.remove());
    return (clone.textContent || "").replace(/\s+/g, " ").trim();
  }

  function cleanTextSnippet(el) {
    const text = getSpeakableText(el);
    if (text.length <= 85) return text;
    return text.slice(0, 82).trimEnd() + "…";
  }

  function getBlockMeta(el, source) {
    const article = el ? el.closest("article.chapter") : null;
    const chapter = article ? article.dataset.chapter || "" : "";
    const titleEl = article ? article.querySelector(".ch-title") : null;
    const chapterTitle = titleEl
      ? (titleEl.textContent || "").replace(/\s+/g, " ").trim()
      : "";
    const paraIndex =
      el && el.dataset.rtIdx !== undefined ? parseInt(el.dataset.rtIdx, 10) : -1;

    return {
      scrollY: Math.round(window.scrollY),
      pct: getDocScrollPct(),
      chapter,
      chapterTitle,
      paraIndex,
      snippet: cleanTextSnippet(el),
      source: source || "scroll",
      updatedAt: Date.now(),
    };
  }

  function findViewportBlock() {
    if (!blocks.length) return null;
    const targetY = window.innerHeight * 0.28;
    let bestEl = null;
    let bestDist = Infinity;

    for (let i = 0; i < blocks.length; i++) {
      const el = blocks[i];
      const rect = el.getBoundingClientRect();
      if (rect.height === 0 && rect.width === 0) continue;
      if (rect.bottom < 0) continue;
      if (rect.top > window.innerHeight) {
        if (bestEl) break;
      }
      const dist = Math.abs(rect.top - targetY);
      if (dist < bestDist) {
        bestDist = dist;
        bestEl = el;
      }
    }
    return bestEl;
  }

  function findBlockFromSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return null;
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < MIN_SELECTION_LEN) return null;

    const nodes = [sel.anchorNode, sel.focusNode];
    for (let i = 0; i < nodes.length; i++) {
      let node = nodes[i];
      if (!node) continue;
      if (node.nodeType === Node.TEXT_NODE) {
        node = node.parentElement;
      }
      if (!node || typeof node.closest !== "function") continue;
      if (node.closest(".rt-player, .rt-banner, .rt-dock, .rt-para-play")) {
        continue;
      }
      const block = node.closest(blockSelector);
      if (block && block.dataset.rtIdx !== undefined) {
        return block;
      }
    }
    return null;
  }

  function sourceLabel(source) {
    switch (source) {
      case "tts":
        return "Seleksi TTS";
      case "shortcut":
        return "Shortcut Option+Esc";
      case "manual":
        return "Penanda Manual";
      default:
        return "Scroll Terakhir";
    }
  }

  function formatChapterBadge(entry) {
    const parts = [];
    if (entry.chapter) parts.push("Bab " + entry.chapter);
    if (typeof entry.pct === "number") parts.push(entry.pct.toFixed(1) + "%");
    return parts.join(" · ");
  }

  function applyMarker(el, entry) {
    document.querySelectorAll(".rt-last-marker").forEach((prev) => {
      prev.classList.remove("rt-last-marker", "rt-pulse");
      prev.removeAttribute("data-rt-badge");
    });
    if (!el || !entry) return;
    const label = sourceLabel(entry.source);
    const badge = "🔖 " + label + (entry.chapter ? " · Bab " + entry.chapter : "");
    el.setAttribute("data-rt-badge", badge);
    el.classList.add("rt-last-marker");
  }

  function applySpeakingHighlight(el) {
    document.querySelectorAll(".rt-speaking").forEach((prev) => {
      prev.classList.remove("rt-speaking");
    });
    if (el) {
      el.classList.add("rt-speaking");
    }
  }

  function pulseElement(el) {
    if (!el) return;
    el.classList.remove("rt-pulse");
    void el.offsetWidth;
    el.classList.add("rt-pulse");
    setTimeout(() => {
      el.classList.remove("rt-pulse");
    }, 2300);
  }

  // --- Toast ---
  let toastEl = null;
  let toastTimer = null;

  function ensureToast() {
    if (toastEl) return toastEl;
    toastEl = document.createElement("div");
    toastEl.className = "rt-toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    document.body.appendChild(toastEl);
    return toastEl;
  }

  function showToast(msg) {
    const el = ensureToast();
    el.textContent = msg;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, TOAST_DURATION_MS);
  }

  // --- Jump Helper ---
  function getPrimaryEntry() {
    if (state.pin) return state.pin;
    if (state.lastScroll && state.lastScroll.scrollY > MIN_SCROLL_SAVE) {
      return state.lastScroll;
    }
    return null;
  }

  function jumpToEntry(entry) {
    if (!entry) return;
    const targetEl =
      entry.paraIndex >= 0 && entry.paraIndex < blocks.length
        ? blocks[entry.paraIndex]
        : null;

    if (targetEl) {
      if (state.pin && entry === state.pin) {
        applyMarker(targetEl, entry);
      }
      targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => pulseElement(targetEl), 260);
    } else if (typeof entry.scrollY === "number") {
      window.scrollTo({ top: entry.scrollY, behavior: "smooth" });
    }
    hideBanner();
  }

  // --- TTS Engine (Native Web Speech API + Local Damayanti Streaming Daemon) ---
  let availableVoices = [];
  let daemonVoice = null;
  let daemonProbeInFlight = null;
  let lastDaemonProbeAt = 0;
  let daemonWs = null;
  let daemonWsReadyPromise = null;
  let daemonAudioCtx = null;
  let daemonReqSeq = 1;
  let activeDaemonReqId = 0;
  let daemonScheduledSources = [];
  let daemonHighlightRaf = null;
  let daemonHighlightTimer = null;
  let daemonEndTimer = null;
  let activeDaemonRun = null;

  function getDaemonBaseUrl() {
    const raw =
      typeof window !== "undefined" &&
      typeof window.RT_DAMAYANTI_DAEMON_URL === "string" &&
      window.RT_DAMAYANTI_DAEMON_URL.trim()
        ? window.RT_DAMAYANTI_DAEMON_URL.trim()
        : DEFAULT_DAEMON_URL;
    return raw.replace(/\/+$/, "");
  }

  function buildDaemonWsUrl(wsPath) {
    const base = getDaemonBaseUrl();
    const path = wsPath && wsPath.startsWith("/") ? wsPath : "/" + (wsPath || "ws");
    const wsBase = base.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
    return wsBase + path;
  }

  function bytesToSeconds(byteOffset, sampleRate) {
    const bps = (Number(sampleRate) || 22050) * 2;
    return Math.max(0, Number(byteOffset) || 0) / bps;
  }

  function parsePcmFrame(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < DAEMON_PCM_FRAME_HEADER_BYTES) {
      return null;
    }
    const view = new DataView(arrayBuffer);
    const reqId = view.getUint32(0, true);
    const chunkByteStart = view.getUint32(4, true);
    const pcmLen = view.getUint32(8, true);
    const availableBytes = arrayBuffer.byteLength - DAEMON_PCM_FRAME_HEADER_BYTES;
    const safeLen = Math.min(pcmLen, availableBytes);
    const sampleCount = Math.floor(safeLen / 2);
    const pcmStart = DAEMON_PCM_FRAME_HEADER_BYTES;
    let samples;
    if (pcmStart % 2 === 0 && sampleCount * 2 <= availableBytes) {
      samples = new Int16Array(arrayBuffer, pcmStart, sampleCount);
    } else {
      samples = new Int16Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        samples[i] = view.getInt16(pcmStart + i * 2, true);
      }
    }
    return { reqId, chunkByteStart, pcmLen: safeLen, samples };
  }

  function findWordIndexForCharOffset(words, charIndex, charLength, chunkTextLen) {
    if (!words || !words.length) return -1;
    const start = typeof charIndex === "number" ? charIndex : -1;
    if (start < 0 || (typeof chunkTextLen === "number" && start >= chunkTextLen)) {
      return -1;
    }
    const spanLen = Math.max(1, typeof charLength === "number" && charLength > 0 ? charLength : 1);
    const end = start + spanLen;

    // 1. Prefer exact containment or overlap with [relStart, relEnd)
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (start < w.relEnd && end > w.relStart) {
        return i;
      }
    }
    // 2. Fallback to the nearest following word
    for (let i = 0; i < words.length; i++) {
      if (words[i].relStart >= start) {
        return i;
      }
    }
    return words.length - 1;
  }

  function resolveActiveWordFromTimeline(timeline, elapsedSec, lookaheadSec) {
    if (!timeline || !timeline.length) return -1;
    const threshold = (Number(elapsedSec) || 0) + (lookaheadSec !== undefined ? Number(lookaheadSec) : DAEMON_HIGHLIGHT_LOOKAHEAD_SEC);
    let chosen = -1;
    for (let i = 0; i < timeline.length; i++) {
      if (timeline[i].timeSec <= threshold) {
        chosen = timeline[i].wordIdx;
      } else {
        break;
      }
    }
    return chosen;
  }

  function hasNativeDamayanti(voices) {
    return (voices || []).some((v) => /damayanti/i.test((v && v.name) || ""));
  }

  function ensureAudioContext() {
    if (!hasWebAudio) return null;
    if (!daemonAudioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      daemonAudioCtx = new Ctx();
    }
    if (daemonAudioCtx && daemonAudioCtx.state === "suspended" && typeof daemonAudioCtx.resume === "function") {
      try {
        const res = daemonAudioCtx.resume();
        if (res && typeof res.catch === "function") res.catch(() => {});
      } catch (_) {}
    }
    return daemonAudioCtx;
  }

  function clearDaemonTimers() {
    if (daemonHighlightRaf !== null) {
      if (typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(daemonHighlightRaf);
      }
      daemonHighlightRaf = null;
    }
    if (daemonHighlightTimer !== null) {
      clearInterval(daemonHighlightTimer);
      daemonHighlightTimer = null;
    }
    if (daemonEndTimer !== null) {
      clearTimeout(daemonEndTimer);
      daemonEndTimer = null;
    }
  }

  function cancelDaemonPlayback(sendStop) {
    clearDaemonTimers();
    if (daemonScheduledSources.length) {
      for (let i = 0; i < daemonScheduledSources.length; i++) {
        const src = daemonScheduledSources[i];
        try {
          src.onended = null;
        } catch (_) {}
        try {
          src.stop();
        } catch (_) {}
        try {
          src.disconnect();
        } catch (_) {}
      }
      daemonScheduledSources = [];
    }
    const prevId = activeDaemonReqId;
    activeDaemonReqId = 0;
    activeDaemonRun = null;
    if (sendStop && prevId && daemonWs && daemonWs.readyState === 1) {
      try {
        daemonWs.send(JSON.stringify({ type: "stop", id: prevId }));
      } catch (_) {}
    }
  }

  function handleDaemonWsMessage(ev) {
    const run = activeDaemonRun;
    if (!run) return;
    if (typeof ev.data === "string") {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      if (typeof msg.id === "number" && msg.id !== run.reqId) return;
      if (typeof run.onJson === "function") {
        run.onJson(msg);
      }
    } else if (ev.data instanceof ArrayBuffer) {
      const frame = parsePcmFrame(ev.data);
      if (!frame || frame.reqId !== run.reqId) return;
      if (typeof run.onPcm === "function") {
        run.onPcm(frame);
      }
    }
  }

  function ensureDaemonWebSocket() {
    if (!hasWebSocket) {
      return Promise.reject(new Error("WebSocket tidak didukung browser ini"));
    }
    if (daemonWs && daemonWs.readyState === 1) {
      return Promise.resolve(daemonWs);
    }
    if (daemonWsReadyPromise) {
      return daemonWsReadyPromise;
    }

    const wsPath = daemonVoice && daemonVoice.wsPath ? daemonVoice.wsPath : "/ws";
    const wsUrl = buildDaemonWsUrl(wsPath);

    daemonWsReadyPromise = new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      try {
        ws = new window.WebSocket(wsUrl);
      } catch (err) {
        daemonWsReadyPromise = null;
        reject(err);
        return;
      }
      ws.binaryType = "arraybuffer";

      const connectTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch (_) {}
          if (daemonWs === ws) daemonWs = null;
          daemonWsReadyPromise = null;
          reject(new Error("Timeout menghubungkan ke daemon Damayanti lokal"));
        }
      }, 2000);

      ws.onopen = () => {
        clearTimeout(connectTimer);
        daemonWs = ws;
        daemonWsReadyPromise = null;
        if (!settled) {
          settled = true;
          resolve(ws);
        }
      };

      ws.onmessage = handleDaemonWsMessage;

      ws.onerror = () => {
        clearTimeout(connectTimer);
        if (daemonWs === ws) daemonWs = null;
        daemonWsReadyPromise = null;
        if (!settled) {
          settled = true;
          reject(new Error("Gagal membuka koneksi WebSocket ke daemon Damayanti"));
        }
      };

      ws.onclose = () => {
        clearTimeout(connectTimer);
        if (daemonWs === ws) daemonWs = null;
        daemonWsReadyPromise = null;
        if (!settled) {
          settled = true;
          reject(new Error("Koneksi WebSocket ke daemon Damayanti terputus"));
        } else if (activeDaemonRun && typeof activeDaemonRun.onClose === "function") {
          activeDaemonRun.onClose();
        }
      };
    });

    return daemonWsReadyPromise;
  }

  function probeDaemonHealth(force) {
    if (!hasDaemonCapability) return Promise.resolve(false);
    const forceDaemon =
      typeof window !== "undefined" && Boolean(window.RT_FORCE_DAMAYANTI_DAEMON);
    // Guarantee zero-daemon behavior on macOS when native Damayanti exists
    if (hasNativeDamayanti(availableVoices) && !forceDaemon) {
      return Promise.resolve(false);
    }
    const now = Date.now();
    if (!force && lastDaemonProbeAt > 0 && now - lastDaemonProbeAt < DAEMON_REPROBE_COOLDOWN_MS) {
      return Promise.resolve(Boolean(daemonVoice));
    }
    if (daemonProbeInFlight) return daemonProbeInFlight;

    lastDaemonProbeAt = now;
    const url = getDaemonBaseUrl() + "/health";
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => {
          try {
            controller.abort();
          } catch (_) {}
        }, DAEMON_HEALTH_TIMEOUT_MS)
      : null;

    daemonProbeInFlight = window
      .fetch(url, {
        method: "GET",
        cache: "no-store",
        signal: controller ? controller.signal : undefined,
      })
      .then((res) => {
        if (!res || !res.ok) throw new Error("health not ok");
        return res.json();
      })
      .then((data) => {
        if (!data || data.status !== "ok") throw new Error("invalid health payload");
        daemonVoice = {
          __rtDaemon: true,
          name:
            data.mode === "mock"
              ? "Damayanti (Lokal · Mock)"
              : "Damayanti (Lokal)",
          voiceURI: DAEMON_VOICE_ID,
          lang: data.lang || "id-ID",
          sampleRate: Number(data.sampleRate) || 22050,
          bytesPerSecond: Number(data.bytesPerSecond) || 44100,
          wsPath: typeof data.wsPath === "string" ? data.wsPath : "/ws",
          mode: data.mode || "vocalizer",
        };
        selectedVoice = pickPreferredVoice(availableVoices, daemonVoice);
        populateVoiceSelect();
        if (ttsState === "idle") {
          updatePlayerUI();
        }
        return true;
      })
      .catch(() => {
        if (daemonVoice && ttsState === "idle") {
          daemonVoice = null;
          selectedVoice = pickPreferredVoice(availableVoices, null);
          populateVoiceSelect();
          updatePlayerUI();
        } else {
          daemonVoice = null;
        }
        return false;
      })
      .finally(() => {
        if (timer !== null) clearTimeout(timer);
        daemonProbeInFlight = null;
      });

    return daemonProbeInFlight;
  }
  let selectedVoice = null;
  let ttsState = "idle"; // "idle" | "playing" | "paused"
  let currentBlockIdx = -1;
  let currentChunkIdx = 0;
  let currentChunks = [];
  let wrappedEl = null;
  let activeChunkSpans = [];
  let activeWordSpan = null;
  let playSessionId = 0;
  let wordTimer = null;
  let msPerWeightBase = 68;

  function stopWordTimer() {
    if (wordTimer !== null) {
      clearInterval(wordTimer);
      wordTimer = null;
    }
  }

  function clearWordClasses() {
    if (activeWordSpan) {
      activeWordSpan.classList.remove("rt-w-active");
      activeWordSpan = null;
    }
    if (activeChunkSpans.length) {
      for (let i = 0; i < activeChunkSpans.length; i++) {
        activeChunkSpans[i].classList.remove("rt-w-chunk", "rt-w-active");
      }
      activeChunkSpans = [];
    }
  }

  function unwrapParagraphWords(el) {
    clearWordClasses();
    const target = el || wrappedEl;
    if (!target) return;
    const spans = target.querySelectorAll("span.rt-w");
    for (let i = 0; i < spans.length; i++) {
      const sp = spans[i];
      if (sp.parentNode) {
        sp.parentNode.replaceChild(
          document.createTextNode(sp.textContent || ""),
          sp
        );
      }
    }
    try {
      target.normalize();
    } catch (_) {}
    if (target === wrappedEl) {
      wrappedEl = null;
    }
  }

  function calcWordWeight(raw) {
    const clean = raw
      .replace(/^[("'“‘\[—–-]+/, "")
      .replace(/[.,;:!?…"”’)\]—–-]+$/, "");
    let weight = Math.max(2, clean.length || raw.length);
    if (/[.!?…]["”’)\]]*$/.test(raw)) {
      weight += 8;
    } else if (/[;:—–]["”’)\]]*$/.test(raw)) {
      weight += 6;
    } else if (/[,]["”’)\]]*$/.test(raw)) {
      weight += 4;
    }
    return weight;
  }

  function wrapParagraphWords(el) {
    if (wrappedEl) {
      unwrapParagraphWords(wrappedEl);
    }
    if (!el) return { text: "", wordEntries: [] };

    const textNodes = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (
          parent &&
          parent.closest("a.fn-ref, sup, .rt-para-play, [data-rt-ui]")
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue && n.nodeValue.length > 0) {
        textNodes.push(n);
      }
    }

    const wordEntries = [];
    let speakText = "";

    for (let i = 0; i < textNodes.length; i++) {
      const node = textNodes[i];
      const val = node.nodeValue || "";
      const parts = val.split(/([^\s—–]+|[\s—–]+)/g);
      const frag = document.createDocumentFragment();

      for (let j = 0; j < parts.length; j++) {
        const part = parts[j];
        if (!part) continue;

        if (/^[\s—–]+$/.test(part)) {
          frag.appendChild(document.createTextNode(part));
          if (/[—–]/.test(part) && wordEntries.length > 0) {
            wordEntries[wordEntries.length - 1].weight += 6;
            if (speakText && !speakText.endsWith(" ")) {
              speakText += " ";
            }
          } else if (speakText && !speakText.endsWith(" ")) {
            speakText += " ";
          }
        } else {
          const sp = document.createElement("span");
          sp.className = "rt-w";
          sp.textContent = part;
          frag.appendChild(sp);

          const start = speakText.length;
          speakText += part;
          const end = speakText.length;

          wordEntries.push({
            span: sp,
            raw: part,
            start,
            end,
            weight: calcWordWeight(part),
          });
        }
      }

      if (node.parentNode) {
        node.parentNode.replaceChild(frag, node);
      }
    }

    wrappedEl = el;
    return { text: speakText.trim(), wordEntries };
  }

  function buildWordChunks(wordEntries, maxLen) {
    if (!wordEntries || !wordEntries.length) return [];
    const limit = maxLen || MAX_CHUNK_LEN;
    const chunks = [];
    let group = [];
    let groupLen = 0;

    function flushGroup() {
      if (!group.length) return;
      const words = [];
      let text = "";
      let cum = 0;

      for (let i = 0; i < group.length; i++) {
        const entry = group[i];
        if (i > 0) text += " ";
        const relStart = text.length;
        text += entry.raw;
        const relEnd = text.length;
        const cumStart = cum;
        cum += entry.weight;
        words.push({
          span: entry.span,
          relStart,
          relEnd,
          cumStart,
          cumEnd: cum,
        });
      }

      chunks.push({
        text,
        words,
        totalWeight: cum,
      });
      group = [];
      groupLen = 0;
    }

    for (let i = 0; i < wordEntries.length; i++) {
      const entry = wordEntries[i];
      const nextLen = group.length === 0 ? entry.raw.length : groupLen + 1 + entry.raw.length;

      if (group.length > 0 && nextLen > limit) {
        flushGroup();
      }

      group.push(entry);
      groupLen = group.length === 1 ? entry.raw.length : groupLen + 1 + entry.raw.length;

      // Break cleanly after sentence-ending punctuation
      if (/[.!?…]["”’)\]]*$/.test(entry.raw) && groupLen >= 40) {
        flushGroup();
      }
    }
    flushGroup();
    return chunks;
  }

  let playerEl = null;
  let ttsDockBtn = null;
  let playPauseBtn = null;
  let modeToggleBtn = null;
  let rateSelect = null;
  let voiceSelect = null;
  let statusEl = null;

  function isIndonesianVoice(voice) {
    const lang = (voice && voice.lang ? voice.lang : "").toLowerCase();
    return lang.startsWith("id-") || lang.startsWith("id_") || lang === "id";
  }

  function pickPreferredVoice(voices, localDaemonVoice) {
    const list = Array.isArray(voices) ? voices : [];
    const daemon =
      localDaemonVoice !== undefined ? localDaemonVoice : daemonVoice;

    if (ttsPrefs.voiceName) {
      if (
        daemon &&
        (ttsPrefs.voiceName === daemon.name ||
          ttsPrefs.voiceName === DAEMON_VOICE_ID)
      ) {
        return daemon;
      }
      const saved = list.find((v) => v.name === ttsPrefs.voiceName);
      if (saved) return saved;
    }

    const damayantiEnhanced = list.find(
      (v) =>
        /damayanti/i.test(v.name) &&
        (/enhanced|premium/i.test(v.name) || /enhanced|premium/i.test(v.voiceURI || ""))
    );
    if (damayantiEnhanced) return damayantiEnhanced;

    const damayanti = list.find((v) => /damayanti/i.test(v.name));
    if (damayanti) return damayanti;

    if (daemon) return daemon;

    const anyId = list.find((v) => isIndonesianVoice(v));
    if (anyId) return anyId;

    return list.length ? list[0] : null;
  }

  function refreshVoices() {
    availableVoices = hasSpeech ? synth.getVoices() || [] : [];
    selectedVoice = pickPreferredVoice(availableVoices, daemonVoice);
    populateVoiceSelect();
    if (ttsState === "idle") {
      updatePlayerUI();
    }
  }

  function populateVoiceSelect() {
    if (!voiceSelect) return;
    voiceSelect.innerHTML = "";

    const idVoices = [];
    if (daemonVoice) {
      idVoices.push(daemonVoice);
    }
    availableVoices.filter(isIndonesianVoice).forEach((v) => idVoices.push(v));
    const otherVoices = availableVoices.filter((v) => !isIndonesianVoice(v));

    if (idVoices.length) {
      const groupId = document.createElement("optgroup");
      groupId.label = "Bahasa Indonesia";
      idVoices.forEach((v) => {
        const opt = document.createElement("option");
        opt.value = v.name;
        opt.textContent = v.name;
        groupId.appendChild(opt);
      });
      voiceSelect.appendChild(groupId);
    }

    if (otherVoices.length) {
      const groupOther = document.createElement("optgroup");
      groupOther.label = "Suara Lainnya";
      otherVoices.forEach((v) => {
        const opt = document.createElement("option");
        opt.value = v.name;
        opt.textContent = v.name + (v.lang ? " (" + v.lang + ")" : "");
        groupOther.appendChild(opt);
      });
      voiceSelect.appendChild(groupOther);
    }

    if (selectedVoice) {
      voiceSelect.value = selectedVoice.name;
    }
  }

  function findNextSpeakableIndex(startIdx, step) {
    const dir = step >= 0 ? 1 : -1;
    let i = startIdx;
    while (i >= 0 && i < blocks.length) {
      if (getSpeakableText(blocks[i]).length > 0) {
        return i;
      }
      i += dir;
    }
    return -1;
  }

  function getDefaultStartIndex() {
    if (
      state.pin &&
      state.pin.paraIndex >= 0 &&
      state.pin.paraIndex < blocks.length
    ) {
      const idx = findNextSpeakableIndex(state.pin.paraIndex, 1);
      if (idx !== -1) return idx;
    }
    const vp = findViewportBlock();
    if (vp && vp.dataset.rtIdx !== undefined) {
      const idx = findNextSpeakableIndex(parseInt(vp.dataset.rtIdx, 10), 1);
      if (idx !== -1) return idx;
    }
    return findNextSpeakableIndex(0, 1);
  }

  function getChapterLabel(idx) {
    if (idx < 0 || idx >= blocks.length) return "";
    const article = blocks[idx].closest("article.chapter");
    const ch = article ? article.dataset.chapter || "" : "";
    return ch ? "Bab " + ch : "Teks";
  }

  function updatePlayerUI(customStatus) {
    if (playPauseBtn) {
      playPauseBtn.textContent = ttsState === "playing" ? "⏸" : "▶";
      playPauseBtn.title =
        ttsState === "playing"
          ? "Jeda (S / Option+Space)"
          : "Putar (S / Option+Space)";
      playPauseBtn.setAttribute(
        "aria-label",
        ttsState === "playing" ? "Jeda TTS" : "Putar TTS"
      );
    }
    if (modeToggleBtn) {
      modeToggleBtn.textContent = ttsPrefs.continuous ? "🔁 Kontinu" : "1️⃣ 1 Paragraf";
      modeToggleBtn.title = ttsPrefs.continuous
        ? "Mode Kontinu: otomatis lanjut ke paragraf berikutnya (klik untuk ubah)"
        : "Mode 1 Paragraf: berhenti setelah 1 paragraf selesai (klik untuk ubah)";
    }
    if (rateSelect) {
      rateSelect.value = String(ttsPrefs.rate);
    }
    if (statusEl) {
      if (customStatus) {
        statusEl.textContent = customStatus;
      } else if (ttsState === "playing" && currentBlockIdx >= 0) {
        statusEl.textContent =
          "Membaca · " +
          getChapterLabel(currentBlockIdx) +
          " · Paragraf " +
          (currentBlockIdx + 1) +
          "/" +
          blocks.length;
      } else if (ttsState === "paused" && currentBlockIdx >= 0) {
        statusEl.textContent =
          "Dijeda · " +
          getChapterLabel(currentBlockIdx) +
          " · Paragraf " +
          (currentBlockIdx + 1) +
          "/" +
          blocks.length;
      } else {
        const vName = selectedVoice ? selectedVoice.name : "Suara sistem";
        statusEl.textContent = "Siap · " + vName;
      }
    }
  }

  function fallbackFromDaemonToBrowser(sessionId) {
    cancelDaemonPlayback(false);
    daemonVoice = null;
    selectedVoice = pickPreferredVoice(availableVoices, null);
    populateVoiceSelect();
    if (hasSpeech && sessionId === playSessionId && ttsState === "playing") {
      showToast("⚠️ Daemon Damayanti lokal tidak terhubung, beralih ke suara browser");
      updatePlayerUI();
      speakCurrentChunk(sessionId);
    } else if (sessionId === playSessionId) {
      pauseTts();
      showToast("⚠️ Daemon Damayanti lokal tidak terhubung");
    }
  }

  function speakChunkViaDaemon(sessionId, chunk) {
    const words = chunk.words;
    const totalWeight = chunk.totalWeight;
    const chunkText = chunk.text;
    const audioCtx = ensureAudioContext();
    if (!audioCtx) {
      fallbackFromDaemonToBrowser(sessionId);
      return;
    }

    // Highlight active sentence/chunk spans
    activeChunkSpans = [];
    for (let i = 0; i < words.length; i++) {
      words[i].span.classList.add("rt-w-chunk");
      activeChunkSpans.push(words[i].span);
    }

    let activeWordIdx = -1;
    function highlightWordIndex(idx) {
      if (idx < 0 || idx >= words.length) return;
      if (idx === activeWordIdx) return;
      if (activeWordSpan) {
        activeWordSpan.classList.remove("rt-w-active");
      }
      activeWordIdx = idx;
      activeWordSpan = words[idx].span;
      activeWordSpan.classList.add("rt-w-active");
    }

    if (words.length) {
      highlightWordIndex(0);
    }

    const reqId = daemonReqSeq++;
    const sampleRate =
      selectedVoice && selectedVoice.sampleRate ? selectedVoice.sampleRate : 22050;
    const run = {
      reqId,
      sessionId,
      sampleRate,
      wordTimeline: [],
      startAudioTime: null,
      nextPlayTime: 0,
      driftSec: 0,
      lastSource: null,
      doneReceived: false,
      advanced: false,
      onJson: null,
      onPcm: null,
      onClose: null,
    };
    activeDaemonReqId = reqId;
    activeDaemonRun = run;

    function finishChunk() {
      if (run.advanced) return;
      run.advanced = true;
      clearDaemonTimers();
      if (activeDaemonReqId === reqId) {
        activeDaemonReqId = 0;
        activeDaemonRun = null;
      }
      if (sessionId !== playSessionId || ttsState !== "playing") return;
      currentChunkIdx++;
      speakCurrentChunk(sessionId);
    }

    function syncHighlightTick() {
      if (sessionId !== playSessionId || ttsState !== "playing" || activeDaemonReqId !== reqId) {
        clearDaemonTimers();
        return;
      }
      if (run.startAudioTime !== null && words.length) {
        const elapsedSec = audioCtx.currentTime - run.startAudioTime - run.driftSec;
        if (elapsedSec >= 0) {
          if (run.wordTimeline.length > 0) {
            const idx = resolveActiveWordFromTimeline(
              run.wordTimeline,
              elapsedSec,
              DAEMON_HIGHLIGHT_LOOKAHEAD_SEC
            );
            if (idx >= 0) highlightWordIndex(idx);
          } else if (elapsedSec > 0.25 && totalWeight > 0) {
            // Fallback weighted pacing when a chunk has no word markers (e.g., pure symbols)
            const msPerWeight = msPerWeightBase / (ttsPrefs.rate || 1.15);
            const elapsedWeight = (elapsedSec * 1000) / msPerWeight;
            let nextIdx = words.length - 1;
            for (let i = 0; i < words.length; i++) {
              if (elapsedWeight < words[i].cumEnd) {
                nextIdx = i;
                break;
              }
            }
            highlightWordIndex(nextIdx);
          }
        }
      }
    }

    function startHighlightSyncLoop() {
      clearDaemonTimers();
      daemonHighlightTimer = setInterval(syncHighlightTick, 30);
      if (typeof window.requestAnimationFrame === "function") {
        const rafStep = () => {
          if (sessionId !== playSessionId || ttsState !== "playing" || activeDaemonReqId !== reqId) {
            daemonHighlightRaf = null;
            return;
          }
          syncHighlightTick();
          daemonHighlightRaf = window.requestAnimationFrame(rafStep);
        };
        daemonHighlightRaf = window.requestAnimationFrame(rafStep);
      }
    }

    function scheduleEndAfterAudio() {
      if (run.advanced || sessionId !== playSessionId || ttsState !== "playing") return;
      const remainingMs =
        run.startAudioTime !== null
          ? Math.max(0, (run.nextPlayTime - audioCtx.currentTime) * 1000)
          : 0;
      if (run.lastSource) {
        run.lastSource.onended = () => {
          if (daemonEndTimer !== null) {
            clearTimeout(daemonEndTimer);
            daemonEndTimer = null;
          }
          finishChunk();
        };
      }
      daemonEndTimer = setTimeout(() => {
        daemonEndTimer = null;
        finishChunk();
      }, Math.ceil(remainingMs) + 30);
    }

    run.onJson = (msg) => {
      if (sessionId !== playSessionId || ttsState !== "playing" || activeDaemonReqId !== reqId) {
        return;
      }
      if (msg.type === "start") {
        if (typeof msg.sampleRate === "number" && msg.sampleRate > 0) {
          run.sampleRate = msg.sampleRate;
        }
      } else if (msg.type === "markers" && Array.isArray(msg.markers)) {
        for (let i = 0; i < msg.markers.length; i++) {
          const m = msg.markers[i];
          if (!m || m.type !== "word") continue;
          const wordIdx = findWordIndexForCharOffset(
            words,
            m.charIndex,
            m.charLength,
            chunkText.length
          );
          if (wordIdx < 0) continue;
          const timeSec =
            typeof m.destByteOffset === "number"
              ? bytesToSeconds(m.destByteOffset, run.sampleRate)
              : Number(m.timeSec) || 0;
          run.wordTimeline.push({ timeSec, wordIdx });
        }
        run.wordTimeline.sort((a, b) => a.timeSec - b.timeSec);
      } else if (msg.type === "done") {
        run.doneReceived = true;
        if (msg.stopped) {
          clearDaemonTimers();
          return;
        }
        scheduleEndAfterAudio();
      } else if (msg.type === "error") {
        fallbackFromDaemonToBrowser(sessionId);
      }
    };

    run.onPcm = (frame) => {
      if (sessionId !== playSessionId || ttsState !== "playing" || activeDaemonReqId !== reqId) {
        return;
      }
      const samples = frame.samples;
      if (!samples || !samples.length) return;
      const sr = run.sampleRate || 22050;
      const audioBuffer = audioCtx.createBuffer(1, samples.length, sr);
      const ch = audioBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) {
        ch[i] = samples[i] / 32768;
      }
      const src = audioCtx.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(audioCtx.destination);

      const now = audioCtx.currentTime;
      let playAt;
      if (run.startAudioTime === null) {
        run.startAudioTime = now + 0.03;
        run.nextPlayTime = run.startAudioTime;
        playAt = run.startAudioTime;
      } else if (now > run.nextPlayTime) {
        playAt = now + 0.01;
        run.driftSec += playAt - run.nextPlayTime;
      } else {
        playAt = run.nextPlayTime;
      }

      daemonScheduledSources.push(src);
      run.lastSource = src;
      src.start(playAt);
      run.nextPlayTime = playAt + audioBuffer.duration;
    };

    run.onClose = () => {
      if (sessionId === playSessionId && ttsState === "playing" && activeDaemonReqId === reqId && !run.doneReceived) {
        fallbackFromDaemonToBrowser(sessionId);
      }
    };

    startHighlightSyncLoop();

    ensureDaemonWebSocket()
      .then((ws) => {
        if (sessionId !== playSessionId || ttsState !== "playing" || activeDaemonReqId !== reqId) {
          return;
        }
        ws.send(
          JSON.stringify({
            type: "speak",
            id: reqId,
            text: chunkText,
            rate: ttsPrefs.rate || 1.15,
            pitch: 100,
            volume: 100,
            waitfactor: 1,
          })
        );
      })
      .catch(() => {
        if (sessionId === playSessionId && ttsState === "playing" && activeDaemonReqId === reqId) {
          fallbackFromDaemonToBrowser(sessionId);
        }
      });
  }

  function speakCurrentChunk(sessionId) {
    if (!hasTts || sessionId !== playSessionId || ttsState !== "playing") {
      return;
    }

    if (currentChunkIdx >= currentChunks.length) {
      // Finished this block
      if (ttsPrefs.continuous) {
        const nextIdx = findNextSpeakableIndex(currentBlockIdx + 1, 1);
        if (nextIdx !== -1) {
          startFromBlock(nextIdx, 0);
        } else {
          stopTts("✓ Selesai membacakan bagian ini");
          showToast("✓ Selesai membacakan bagian ini");
        }
      } else {
        playSessionId++;
        stopWordTimer();
        cancelDaemonPlayback(true);
        unwrapParagraphWords(wrappedEl);
        ttsState = "idle";
        currentChunkIdx = 0;
        applySpeakingHighlight(null);
        updatePlayerUI("Selesai 1 paragraf");
      }
      return;
    }

    stopWordTimer();
    cancelDaemonPlayback(false);
    clearWordClasses();
    const chunk = currentChunks[currentChunkIdx];

    if (selectedVoice && selectedVoice.__rtDaemon) {
      speakChunkViaDaemon(sessionId, chunk);
      return;
    }

    if (!hasSpeech) {
      pauseTts();
      showToast("⚠️ Browser ini tidak mendukung Web Speech TTS");
      return;
    }

    const chunkText = chunk.text;
    const words = chunk.words;
    const totalWeight = chunk.totalWeight;
    const utter = new SpeechSynthesisUtterance(chunkText);
    if (selectedVoice) {
      utter.voice = selectedVoice;
      if (selectedVoice.lang) utter.lang = selectedVoice.lang;
    } else {
      utter.lang = "id-ID";
    }
    utter.rate = ttsPrefs.rate;

    // Highlight active sentence/chunk spans
    activeChunkSpans = [];
    for (let i = 0; i < words.length; i++) {
      words[i].span.classList.add("rt-w-chunk");
      activeChunkSpans.push(words[i].span);
    }

    let activeWordIdx = -1;
    let chunkStartTime = performance.now();
    let anchorTime = chunkStartTime;
    let anchorWeight = 0;

    function highlightWordIndex(idx) {
      if (idx < 0 || idx >= words.length) return;
      if (idx === activeWordIdx) return;
      if (activeWordSpan) {
        activeWordSpan.classList.remove("rt-w-active");
      }
      activeWordIdx = idx;
      activeWordSpan = words[idx].span;
      activeWordSpan.classList.add("rt-w-active");
    }

    if (words.length) {
      highlightWordIndex(0);
      wordTimer = setInterval(() => {
        if (sessionId !== playSessionId || ttsState !== "playing") {
          stopWordTimer();
          return;
        }
        const now = performance.now();
        const msPerWeight = msPerWeightBase / (ttsPrefs.rate || 1.15);
        const elapsedWeight = anchorWeight + (now - anchorTime) / msPerWeight;

        let nextIdx = words.length - 1;
        for (let i = 0; i < words.length; i++) {
          if (elapsedWeight < words[i].cumEnd) {
            nextIdx = i;
            break;
          }
        }
        highlightWordIndex(nextIdx);
      }, 50);
    }

    utter.onstart = () => {
      if (sessionId !== playSessionId || ttsState !== "playing") return;
      chunkStartTime = performance.now();
      anchorTime = chunkStartTime;
      anchorWeight = 0;
      if (words.length) {
        activeWordIdx = -1;
        highlightWordIndex(0);
      }
    };

    utter.onboundary = (ev) => {
      if (sessionId !== playSessionId || ttsState !== "playing") return;
      if (ev.name && ev.name !== "word") return;
      const relStart = typeof ev.charIndex === "number" ? ev.charIndex : -1;
      if (relStart < 0 || relStart >= chunkText.length || !words.length) return;

      // Snap to the whole word containing charIndex (prevents mid-word hits like "joser")
      let snappedIdx = -1;
      for (let i = 0; i < words.length; i++) {
        if (relStart >= words[i].relStart && relStart < words[i].relEnd) {
          snappedIdx = i;
          break;
        }
      }
      if (snappedIdx === -1) {
        for (let i = 0; i < words.length; i++) {
          if (words[i].relStart >= relStart) {
            snappedIdx = i;
            break;
          }
        }
      }
      if (snappedIdx !== -1) {
        const w = words[snappedIdx];
        anchorTime = performance.now();
        anchorWeight = w.cumStart;
        activeWordIdx = -1;
        highlightWordIndex(snappedIdx);
      }
    };

    utter.onend = () => {
      stopWordTimer();
      if (sessionId !== playSessionId || ttsState !== "playing") return;
      if (chunkStartTime > 0 && totalWeight > 0) {
        const elapsedMs = performance.now() - chunkStartTime;
        if (elapsedMs > 120) {
          const observedBase = (elapsedMs * (ttsPrefs.rate || 1.15)) / totalWeight;
          const clamped = Math.max(35, Math.min(130, observedBase));
          msPerWeightBase = 0.65 * msPerWeightBase + 0.35 * clamped;
        }
      }
      currentChunkIdx++;
      speakCurrentChunk(sessionId);
    };

    utter.onerror = (ev) => {
      stopWordTimer();
      if (sessionId !== playSessionId || ttsState !== "playing") return;
      const err = ev && ev.error ? ev.error : "";
      if (err === "canceled" || err === "interrupted") return;
      currentChunkIdx++;
      if (currentChunkIdx < currentChunks.length) {
        speakCurrentChunk(sessionId);
      } else {
        pauseTts();
        showToast("⚠️ Gagal memutar suara TTS");
      }
    };

    try {
      synth.speak(utter);
    } catch (_) {
      pauseTts();
      showToast("⚠️ Browser menolak memutar TTS");
    }
  }

  function startFromBlock(idx, startChunk) {
    if (!hasTts) {
      showToast("⚠️ Browser ini tidak mendukung Web Speech TTS");
      return;
    }
    const targetIdx = findNextSpeakableIndex(idx, 1);
    if (targetIdx === -1) {
      showToast("Tidak ada teks untuk dibacakan");
      return;
    }

    const el = blocks[targetIdx];
    const { wordEntries } = wrapParagraphWords(el);
    const chunks = buildWordChunks(wordEntries, MAX_CHUNK_LEN);
    if (!chunks.length) {
      unwrapParagraphWords(el);
      return;
    }

    playSessionId++;
    const sessionId = playSessionId;
    cancelDaemonPlayback(true);
    if (hasSpeech) {
      try {
        synth.cancel();
      } catch (_) {}
    }

    currentBlockIdx = targetIdx;
    currentChunks = chunks;
    currentChunkIdx = Math.max(0, Math.min(startChunk || 0, chunks.length - 1));
    ttsState = "playing";

    // Sync reading progress marker & smooth scroll to active block
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    recordPin(el, "tts", false, true);
    applySpeakingHighlight(el);
    updatePlayerUI();

    speakCurrentChunk(sessionId);
  }

  function pauseTts() {
    if (!hasTts) return;
    playSessionId++;
    stopWordTimer();
    cancelDaemonPlayback(true);
    if (hasSpeech) {
      try {
        synth.cancel();
      } catch (_) {}
    }
    unwrapParagraphWords(wrappedEl);
    if (ttsState === "playing") {
      ttsState = "paused";
      updatePlayerUI();
    }
  }

  function stopTts(customStatus) {
    if (!hasTts) return;
    playSessionId++;
    stopWordTimer();
    cancelDaemonPlayback(true);
    if (hasSpeech) {
      try {
        synth.cancel();
      } catch (_) {}
    }
    unwrapParagraphWords(wrappedEl);
    ttsState = "idle";
    currentChunkIdx = 0;
    applySpeakingHighlight(null);
    updatePlayerUI(customStatus);
  }

  function togglePlayPause() {
    if (!hasTts) {
      showToast("⚠️ Browser ini tidak mendukung Web Speech TTS");
      return;
    }
    if (ttsState === "playing") {
      pauseTts();
    } else if (ttsState === "paused" && currentBlockIdx >= 0) {
      startFromBlock(currentBlockIdx, currentChunkIdx);
    } else {
      startFromBlock(getDefaultStartIndex(), 0);
    }
  }

  function stepParagraph(delta) {
    if (!blocks.length) return;
    const baseIdx = currentBlockIdx >= 0 ? currentBlockIdx : getDefaultStartIndex();
    const targetIdx = findNextSpeakableIndex(baseIdx + delta, delta);
    if (targetIdx === -1) {
      showToast(delta < 0 ? "Sudah di paragraf paling awal" : "Sudah di paragraf terakhir");
      return;
    }
    startFromBlock(targetIdx, 0);
  }

  function changeRateStep(dir) {
    const cur = Number(ttsPrefs.rate) || 1.0;
    let idx = RATE_PRESETS.findIndex((r) => Math.abs(r - cur) < 0.001);
    if (idx === -1) {
      idx =
        dir > 0
          ? RATE_PRESETS.findIndex((r) => r > cur)
          : RATE_PRESETS.map((r) => r < cur).lastIndexOf(true);
      if (idx === -1) idx = dir > 0 ? RATE_PRESETS.length - 1 : 0;
    } else {
      idx = Math.max(0, Math.min(RATE_PRESETS.length - 1, idx + dir));
    }
    const next = RATE_PRESETS[idx];
    if (Math.abs(next - cur) < 0.001) {
      showToast(
        dir > 0
          ? "⚡ Kecepatan maksimum " + next.toFixed(2) + "x"
          : "⚡ Kecepatan minimum " + next.toFixed(2) + "x"
      );
      return;
    }
    ttsPrefs.rate = next;
    saveTtsPrefs();
    updatePlayerUI();
    showToast("⚡ Kecepatan " + next.toFixed(2) + "x");
    if (ttsState === "playing" && currentBlockIdx >= 0) {
      startFromBlock(currentBlockIdx, currentChunkIdx);
    }
  }

  // --- Player UI ---
  function isPlayerOpen() {
    return !!(playerEl && playerEl.classList.contains("show"));
  }

  function showPlayer() {
    if (!hasTts) {
      showToast("⚠️ Browser ini tidak mendukung Web Speech TTS");
      return;
    }
    if (!playerEl) buildPlayer();
    hideBanner();
    playerEl.classList.add("show");
    if (ttsDockBtn) ttsDockBtn.classList.add("active");
    refreshVoices();
    if (!daemonVoice && !hasNativeDamayanti(availableVoices)) {
      probeDaemonHealth(false);
    }
    updatePlayerUI();
  }

  function hidePlayer(stopAudio) {
    if (stopAudio) {
      stopTts();
    }
    if (playerEl) {
      playerEl.classList.remove("show");
    }
    if (ttsDockBtn) {
      ttsDockBtn.classList.remove("active");
    }
  }

  function buildPlayer() {
    if (playerEl || !hasTts) return;
    playerEl = document.createElement("div");
    playerEl.className = "rt-player";
    playerEl.setAttribute("role", "region");
    playerEl.setAttribute("aria-label", "Pemutar TTS bawaan");

    // Row 1: Controls
    const ctrlRow = document.createElement("div");
    ctrlRow.className = "rt-player-row";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "rt-ctrl-btn";
    prevBtn.textContent = "⏮";
    prevBtn.title = "Paragraf sebelumnya (A)";
    prevBtn.setAttribute("aria-label", "Paragraf sebelumnya");
    prevBtn.addEventListener("click", () => stepParagraph(-1));

    playPauseBtn = document.createElement("button");
    playPauseBtn.type = "button";
    playPauseBtn.className = "rt-ctrl-btn primary";
    playPauseBtn.textContent = "▶";
    playPauseBtn.addEventListener("click", togglePlayPause);

    const stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "rt-ctrl-btn";
    stopBtn.textContent = "⏹";
    stopBtn.title = "Hentikan TTS (D)";
    stopBtn.setAttribute("aria-label", "Hentikan TTS");
    stopBtn.addEventListener("click", () => stopTts());

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "rt-ctrl-btn";
    nextBtn.textContent = "⏭";
    nextBtn.title = "Paragraf berikutnya (F)";
    nextBtn.setAttribute("aria-label", "Paragraf berikutnya");
    nextBtn.addEventListener("click", () => stepParagraph(1));

    modeToggleBtn = document.createElement("button");
    modeToggleBtn.type = "button";
    modeToggleBtn.className = "rt-ctrl-btn mode-btn";
    modeToggleBtn.addEventListener("click", () => {
      ttsPrefs.continuous = !ttsPrefs.continuous;
      saveTtsPrefs();
      updatePlayerUI();
      showToast(
        ttsPrefs.continuous ? "🔁 Mode Kontinu aktif" : "1️⃣ Mode 1 Paragraf aktif"
      );
    });

    rateSelect = document.createElement("select");
    rateSelect.className = "rt-select";
    rateSelect.title = "Kecepatan baca TTS";
    rateSelect.setAttribute("aria-label", "Kecepatan baca TTS");
    RATE_PRESETS.forEach((r) => {
      const opt = document.createElement("option");
      opt.value = String(r);
      opt.textContent = r.toFixed(r % 1 === 0 ? 1 : r === 1.15 || r === 1.75 ? 2 : 1) + "x";
      rateSelect.appendChild(opt);
    });
    rateSelect.value = String(ttsPrefs.rate);
    rateSelect.addEventListener("change", () => {
      ttsPrefs.rate = parseFloat(rateSelect.value) || 1.0;
      saveTtsPrefs();
      if (ttsState === "playing" && currentBlockIdx >= 0) {
        startFromBlock(currentBlockIdx, currentChunkIdx);
      }
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "rt-ctrl-btn close-btn";
    closeBtn.textContent = "✕";
    closeBtn.title = "Tutup player & hentikan TTS";
    closeBtn.setAttribute("aria-label", "Tutup TTS player");
    closeBtn.addEventListener("click", () => hidePlayer(true));

    ctrlRow.appendChild(prevBtn);
    ctrlRow.appendChild(playPauseBtn);
    ctrlRow.appendChild(stopBtn);
    ctrlRow.appendChild(nextBtn);
    ctrlRow.appendChild(modeToggleBtn);
    ctrlRow.appendChild(rateSelect);
    ctrlRow.appendChild(closeBtn);

    // Row 2: Status, Dari Awal, Voice Picker
    const metaRow = document.createElement("div");
    metaRow.className = "rt-player-row rt-player-meta";

    statusEl = document.createElement("div");
    statusEl.className = "rt-player-status";

    const fromStartBtn = document.createElement("button");
    fromStartBtn.type = "button";
    fromStartBtn.className = "rt-mini-btn";
    fromStartBtn.textContent = "⏫ Dari Awal";
    fromStartBtn.title = "Mulai membacakan dari paragraf pertama";
    fromStartBtn.addEventListener("click", () => startFromBlock(0, 0));

    voiceSelect = document.createElement("select");
    voiceSelect.className = "rt-select voice-select";
    voiceSelect.title = "Pilih suara TTS";
    voiceSelect.setAttribute("aria-label", "Pilih suara TTS");
    voiceSelect.addEventListener("change", () => {
      const chosen =
        daemonVoice && voiceSelect.value === daemonVoice.name
          ? daemonVoice
          : availableVoices.find((v) => v.name === voiceSelect.value);
      if (chosen) {
        selectedVoice = chosen;
        ttsPrefs.voiceName = chosen.name;
        saveTtsPrefs();
        if (ttsState === "playing" && currentBlockIdx >= 0) {
          startFromBlock(currentBlockIdx, currentChunkIdx);
        } else {
          updatePlayerUI();
        }
      }
    });

    metaRow.appendChild(statusEl);
    metaRow.appendChild(fromStartBtn);
    metaRow.appendChild(voiceSelect);

    playerEl.appendChild(ctrlRow);
    playerEl.appendChild(metaRow);
    document.body.appendChild(playerEl);

    refreshVoices();
    updatePlayerUI();
  }

  // --- Floating Dock UI ---
  let pinBtn = null;
  let jumpBtn = null;

  function updateJumpButton() {
    if (!jumpBtn) return;
    const primary = getPrimaryEntry();
    if (primary) {
      jumpBtn.classList.remove("rt-hidden");
      const ch = primary.chapter ? " · Bab " + primary.chapter : "";
      jumpBtn.title =
        "Lompat ke penanda terakhir (" + sourceLabel(primary.source) + ch + ")";
    } else {
      jumpBtn.classList.add("rt-hidden");
    }
  }

  function buildDock() {
    if (document.querySelector(".rt-dock")) return;
    const dock = document.createElement("div");
    dock.className = "rt-dock";

    if (hasTts) {
      ttsDockBtn = document.createElement("button");
      ttsDockBtn.type = "button";
      ttsDockBtn.id = "rtTtsBtn";
      ttsDockBtn.className = "rt-dock-btn";
      ttsDockBtn.textContent = "🔊";
      ttsDockBtn.title = "Buka TTS Player (Option+Space)";
      ttsDockBtn.setAttribute("aria-label", "Buka TTS Player");
      ttsDockBtn.addEventListener("click", () => {
        if (isPlayerOpen()) {
          hidePlayer(false);
        } else {
          showPlayer();
        }
      });
      dock.appendChild(ttsDockBtn);
    }

    jumpBtn = document.createElement("button");
    jumpBtn.type = "button";
    jumpBtn.id = "rtJumpBtn";
    jumpBtn.className = "rt-dock-btn rt-hidden";
    jumpBtn.textContent = "↩";
    jumpBtn.title = "Lompat ke penanda terakhir";
    jumpBtn.setAttribute("aria-label", "Lompat ke penanda terakhir");
    jumpBtn.addEventListener("click", () => {
      jumpToEntry(getPrimaryEntry());
    });

    pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.id = "rtPinBtn";
    pinBtn.className = "rt-dock-btn";
    pinBtn.textContent = "📌";
    pinBtn.title = "Tandai posisi baca sekarang (Option+B)";
    pinBtn.setAttribute("aria-label", "Tandai posisi baca sekarang");
    pinBtn.addEventListener("click", () => {
      const selBlock = findBlockFromSelection();
      const target = selBlock || findViewportBlock();
      recordPin(target, "manual", true, false);
    });

    dock.appendChild(jumpBtn);
    dock.appendChild(pinBtn);
    document.body.appendChild(dock);
    updateJumpButton();
  }

  // --- Resume Banner (Option 1) ---
  let bannerEl = null;

  function hideBanner() {
    if (bannerEl) {
      bannerEl.classList.remove("show");
    }
  }

  function buildBanner() {
    const primary = getPrimaryEntry();
    if (!primary) return;

    const secondary =
      state.pin &&
      state.lastScroll &&
      state.lastScroll.scrollY > MIN_SCROLL_SAVE &&
      Math.abs((state.pin.scrollY || 0) - (state.lastScroll.scrollY || 0)) >
        DIFF_THRESHOLD_PX
        ? state.lastScroll
        : null;

    if (bannerEl) bannerEl.remove();
    bannerEl = document.createElement("div");
    bannerEl.className = "rt-banner";
    bannerEl.setAttribute("role", "region");
    bannerEl.setAttribute("aria-label", "Lanjutkan membaca");

    const top = document.createElement("div");
    top.className = "rt-banner-top";

    const info = document.createElement("div");
    info.style.minWidth = "0";
    info.style.flex = "1";

    const meta = document.createElement("div");
    meta.className = "rt-banner-meta";
    const metaText = document.createTextNode(
      "Lanjut Baca · " + sourceLabel(primary.source) + " "
    );
    const metaSub = document.createElement("span");
    const badge = formatChapterBadge(primary);
    metaSub.textContent = badge ? "(" + badge + ")" : "";
    meta.appendChild(metaText);
    meta.appendChild(metaSub);
    info.appendChild(meta);

    if (primary.snippet) {
      const snip = document.createElement("div");
      snip.className = "rt-banner-snippet";
      snip.textContent = "“" + primary.snippet + "”";
      info.appendChild(snip);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "rt-banner-close";
    closeBtn.textContent = "✕";
    closeBtn.title = "Tutup";
    closeBtn.setAttribute("aria-label", "Tutup banner lanjut baca");
    closeBtn.addEventListener("click", hideBanner);

    top.appendChild(info);
    top.appendChild(closeBtn);
    bannerEl.appendChild(top);

    const actions = document.createElement("div");
    actions.className = "rt-banner-actions";

    const primaryBtn = document.createElement("button");
    primaryBtn.type = "button";
    primaryBtn.className = "rt-btn-primary";
    primaryBtn.textContent = "↩ Lanjut Baca";
    primaryBtn.addEventListener("click", () => jumpToEntry(primary));
    actions.appendChild(primaryBtn);

    if (hasTts) {
      const playResumeBtn = document.createElement("button");
      playResumeBtn.type = "button";
      playResumeBtn.className = "rt-btn-secondary";
      playResumeBtn.textContent = "🔊 Lanjut & Play";
      playResumeBtn.addEventListener("click", () => {
        showPlayer();
        const idx =
          primary.paraIndex >= 0 && primary.paraIndex < blocks.length
            ? primary.paraIndex
            : getDefaultStartIndex();
        startFromBlock(idx, 0);
      });
      actions.appendChild(playResumeBtn);
    }

    if (secondary) {
      const secBtn = document.createElement("button");
      secBtn.type = "button";
      secBtn.className = "rt-btn-secondary";
      const pctText =
        typeof secondary.pct === "number" ? secondary.pct.toFixed(1) + "%" : "";
      secBtn.textContent =
        "Scroll Terakhir" + (pctText ? " (" + pctText + ")" : "");
      secBtn.addEventListener("click", () => jumpToEntry(secondary));
      actions.appendChild(secBtn);
    }

    bannerEl.appendChild(actions);
    document.body.appendChild(bannerEl);

    requestAnimationFrame(() => {
      bannerEl.classList.add("show");
    });
  }

  // --- Record Pin / Scroll ---
  function recordPin(block, source, alwaysToast, silent) {
    if (!block) return;
    const prevIdx = state.pin ? state.pin.paraIndex : -1;
    const entry = getBlockMeta(block, source);
    saveState({
      pin: entry,
      lastScroll: state.lastScroll,
    });
    applyMarker(block, entry);

    if (silent) return;
    const ch = entry.chapter ? " · Bab " + entry.chapter : "";
    if (source === "tts") {
      if (alwaysToast || entry.paraIndex !== prevIdx) {
        showToast("🎙️ Posisi TTS dicatat" + ch);
      }
    } else if (source === "shortcut") {
      showToast("🎙️ Posisi Option+Esc dicatat" + ch);
    } else if (source === "manual") {
      showToast("📌 Posisi ditandai" + ch);
    }
  }

  function recordScroll() {
    if (window.scrollY <= MIN_SCROLL_SAVE) return;
    const block = findViewportBlock();
    const entry = getBlockMeta(block, "scroll");
    saveState({
      pin: state.pin,
      lastScroll: entry,
    });
  }

  // --- Listeners ---
  let selectionTimer = null;
  function handleSelectionCheck(delayMs) {
    if (selectionTimer) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      const block = findBlockFromSelection();
      if (block) {
        recordPin(block, "tts", false, false);
      }
    }, delayMs);
  }

  let scrollTimer = null;
  function handleScroll() {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(recordScroll, SCROLL_DEBOUNCE_MS);
  }

  function handleKeyDown(e) {
    if (e.altKey) {
      if (e.key === "Escape" || e.code === "Escape") {
        const block = findBlockFromSelection() || findViewportBlock();
        recordPin(block, "shortcut", true, false);
      } else if (e.code === "KeyB" || (e.key && e.key.toLowerCase() === "b")) {
        e.preventDefault();
        const block = findBlockFromSelection() || findViewportBlock();
        recordPin(block, "manual", true, false);
      } else if (e.code === "Space" && hasTts) {
        e.preventDefault();
        if (!isPlayerOpen()) {
          showPlayer();
        }
        togglePlayPause();
      }
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (
      t &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""))
    ) {
      return;
    }
    const ae = document.activeElement;
    if (
      ae &&
      (ae.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName || ""))
    ) {
      return;
    }
    if (!hasTts) return;

    const code = e.code;
    const key = e.key;
    if (code === "KeyA") {
      if (e.repeat) return;
      e.preventDefault();
      if (!isPlayerOpen()) showPlayer();
      stepParagraph(-1);
    } else if (code === "KeyS") {
      if (e.repeat) return;
      e.preventDefault();
      if (!isPlayerOpen()) showPlayer();
      togglePlayPause();
    } else if (code === "KeyD") {
      if (e.repeat) return;
      e.preventDefault();
      stopTts();
    } else if (code === "KeyF") {
      if (e.repeat) return;
      e.preventDefault();
      if (!isPlayerOpen()) showPlayer();
      stepParagraph(1);
    } else if (key === "+" || key === "=" || code === "NumpadAdd") {
      e.preventDefault();
      changeRateStep(1);
    } else if (key === "-" || key === "_" || code === "NumpadSubtract") {
      e.preventDefault();
      changeRateStep(-1);
    }
  }

  // --- Init ---
  function init() {
    injectStyles();
    indexBlocks();

    // Restore visible marker on saved pin immediately
    if (
      state.pin &&
      state.pin.paraIndex >= 0 &&
      state.pin.paraIndex < blocks.length
    ) {
      applyMarker(blocks[state.pin.paraIndex], state.pin);
    }

    buildDock();
    buildBanner();

    if (hasSpeech) {
      refreshVoices();
      if (typeof synth.addEventListener === "function") {
        synth.addEventListener("voiceschanged", refreshVoices);
      } else {
        synth.onvoiceschanged = refreshVoices;
      }
    }

    if (hasDaemonCapability && !hasNativeDamayanti(availableVoices)) {
      probeDaemonHealth(false);
      if (!availableVoices.length) {
        setTimeout(() => {
          refreshVoices();
          if (!daemonVoice && !hasNativeDamayanti(availableVoices)) {
            probeDaemonHealth(false);
          }
        }, 350);
      }
    }

    if (typeof window !== "undefined" && window.__RT_ENABLE_TEST_API__ === true) {
      window.__RT_TEST_API__ = {
        bytesToSeconds,
        parsePcmFrame,
        findWordIndexForCharOffset,
        resolveActiveWordFromTimeline,
        pickPreferredVoice,
        hasNativeDamayanti,
        probeDaemonHealth,
        refreshVoices,
        showPlayer,
        startFromBlock,
        pauseTts,
        stopTts,
        togglePlayPause,
        stepParagraph,
        changeRateStep,
        getState: () => ({
          ttsState,
          currentBlockIdx,
          currentChunkIdx,
          selectedVoice,
          daemonVoice,
          availableVoices,
          rate: ttsPrefs.rate,
          activeDaemonReqId,
          activeWordText: activeWordSpan ? activeWordSpan.textContent : null,
          chunkWordCount: activeChunkSpans.length,
          scheduledSourceCount: daemonScheduledSources.length,
        }),
      };
    }

    document.addEventListener("mouseup", () => handleSelectionCheck(80));
    document.addEventListener("selectionchange", () =>
      handleSelectionCheck(SELECTION_DEBOUNCE_MS)
    );
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") recordScroll();
    });
    function shutdownAllTts() {
      playSessionId++;
      stopWordTimer();
      const hadDaemonReq = activeDaemonReqId > 0;
      cancelDaemonPlayback(true);
      if (
        hadDaemonReq &&
        typeof navigator !== "undefined" &&
        typeof navigator.sendBeacon === "function"
      ) {
        try {
          navigator.sendBeacon(getDaemonBaseUrl() + "/stop");
        } catch (_) {}
      }
      unwrapParagraphWords(wrappedEl);
      if (hasSpeech) {
        try {
          synth.cancel();
        } catch (_) {}
      }
    }
    window.addEventListener("pagehide", () => {
      recordScroll();
      if (hasTts) shutdownAllTts();
    });
    window.addEventListener("beforeunload", () => {
      if (hasTts) shutdownAllTts();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
