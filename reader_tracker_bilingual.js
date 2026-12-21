(() => {
  "use strict";

  const STORAGE_PREFIX = "smw_bilingual_progress_v1::";
  const TTS_PREFS_KEY = "smw_bilingual_tts_prefs_v1";
  const MAX_CHUNK_LEN = 220;
  const TOAST_DURATION_MS = 2400;
  const RATE_PRESETS = [0.8, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75];

  const fileKey = (() => {
    try {
      const path = decodeURIComponent(window.location.pathname || "");
      const name = path.split("/").pop() || "mockup_bilingual.html";
      return STORAGE_PREFIX + name;
    } catch (_) {
      return STORAGE_PREFIX + "mockup_bilingual.html";
    }
  })();

  const hasSpeech =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function";
  const synth = hasSpeech ? window.speechSynthesis : null;

  // --- Preferences (separate voice & rate per language) ---
  function loadTtsPrefs() {
    const defaults = {
      voiceId: "",
      voiceEn: "",
      rateId: 1.15,
      rateEn: 1.0,
      continuous: true,
    };
    try {
      const raw = window.localStorage.getItem(TTS_PREFS_KEY);
      if (!raw) return defaults;
      const p = JSON.parse(raw);
      if (!p || typeof p !== "object") return defaults;
      const clampRate = (v, fb) => {
        const n = Number(v);
        return Number.isFinite(n) && n >= 0.5 && n <= 2.5 ? n : fb;
      };
      return {
        voiceId: typeof p.voiceId === "string" ? p.voiceId : "",
        voiceEn: typeof p.voiceEn === "string" ? p.voiceEn : "",
        rateId: clampRate(p.rateId, 1.15),
        rateEn: clampRate(p.rateEn, 1.0),
        continuous: typeof p.continuous === "boolean" ? p.continuous : true,
      };
    } catch (_) {
      return defaults;
    }
  }

  function saveTtsPrefs() {
    try {
      window.localStorage.setItem(TTS_PREFS_KEY, JSON.stringify(ttsPrefs));
    } catch (_) {}
  }

  function loadState() {
    try {
      const raw = window.localStorage.getItem(fileKey);
      if (!raw) return { pin: null };
      const parsed = JSON.parse(raw);
      return { pin: parsed && parsed.pin ? parsed.pin : null };
    } catch (_) {
      return { pin: null };
    }
  }

  function saveState(next) {
    state = next;
    try {
      window.localStorage.setItem(fileKey, JSON.stringify(state));
    } catch (_) {}
    updateJumpButton();
  }

  let ttsPrefs = loadTtsPrefs();
  let state = loadState();

  // --- Inject Styles ---
  function injectStyles() {
    if (document.getElementById("rt-bi-styles")) return;
    const style = document.createElement("style");
    style.id = "rt-bi-styles";
    style.textContent = `
      .rt-readable {
        position: relative;
        border-radius: 6px;
        transition: background 0.18s ease, box-shadow 0.18s ease;
      }
      .rt-para-play {
        position: absolute;
        left: -28px;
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
        box-shadow: 0 2px 6px rgba(0,0,0,0.08);
        z-index: 6;
      }
      .rt-para-play.lang-en {
        color: var(--accent-en, #0f766e);
        left: -20px;
      }
      .rt-readable:hover .rt-para-play,
      .bi-row:hover .rt-para-play,
      .rt-readable.rt-speaking .rt-para-play,
      .rt-readable.rt-speaking-en .rt-para-play,
      .rt-para-play:focus-visible {
        opacity: 0.94;
      }
      .rt-para-play:hover {
        transform: scale(1.1);
        border-color: var(--accent, #b45309);
        background: var(--accent-soft, rgba(180,83,9,0.12));
      }
      .rt-para-play.lang-en:hover {
        border-color: var(--accent-en, #0f766e);
        background: var(--accent-en-soft, rgba(15,118,110,0.12));
      }
      .rt-readable.rt-speaking {
        background: var(--accent-soft, rgba(180,83,9,0.11));
        box-shadow: -3px 0 0 0 var(--accent, #b45309);
        padding: 4px 8px;
        margin-left: -8px;
        margin-right: -8px;
      }
      .rt-readable.rt-speaking-en {
        background: var(--accent-en-soft, rgba(15,118,110,0.11));
        box-shadow: -3px 0 0 0 var(--accent-en, #0f766e);
        padding: 4px 8px;
        margin-left: -8px;
        margin-right: -8px;
      }
      .rt-w {
        border-radius: 3px;
        transition: background-color 0.08s linear, color 0.08s linear;
      }
      .rt-w.rt-w-active {
        background: var(--accent, #b45309);
        color: #ffffff;
        padding: 0 2px;
      }
      .rt-w.rt-w-active-en {
        background: var(--accent-en, #0f766e);
        color: #ffffff;
        padding: 0 2px;
      }
      .rt-w.rt-w-spoken {
        background: rgba(180, 83, 9, 0.14);
      }
      .rt-w.rt-w-spoken-en {
        background: rgba(15, 118, 110, 0.14);
      }

      /* Floating Dock */
      .rt-dock {
        position: fixed;
        right: 18px;
        bottom: 18px;
        z-index: 70;
        display: flex;
        flex-direction: column;
        gap: 7px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      }
      .rt-dock-btn {
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-card, #fcf9f2);
        color: var(--text, #272019);
        border-radius: 999px;
        padding: 7px 13px;
        font-size: 12px;
        font-weight: 650;
        cursor: pointer;
        box-shadow: var(--shadow, 0 8px 24px rgba(0,0,0,0.1));
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: transform 0.15s ease, border-color 0.15s ease, background 0.15s ease;
        white-space: nowrap;
      }
      .rt-dock-btn:hover {
        transform: translateY(-1px);
        border-color: var(--accent, #b45309);
      }
      .rt-dock-btn.active-id {
        background: var(--accent, #b45309);
        border-color: var(--accent, #b45309);
        color: #fff;
      }
      .rt-dock-btn.active-en {
        background: var(--accent-en, #0f766e);
        border-color: var(--accent-en, #0f766e);
        color: #fff;
      }

      /* Bilingual Floating TTS Player */
      .rt-player {
        position: fixed;
        left: 50%;
        bottom: 16px;
        transform: translateX(-50%) translateY(20px);
        opacity: 0;
        pointer-events: none;
        z-index: 80;
        width: min(720px, calc(100vw - 28px));
        background: var(--bg-card, #fcf9f2);
        border: 1px solid var(--border, #d7cab4);
        border-radius: 14px;
        box-shadow: 0 14px 38px rgba(0, 0, 0, 0.18);
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
        transition: opacity 0.2s ease, transform 0.2s ease;
      }
      .rt-player.show {
        opacity: 1;
        pointer-events: auto;
        transform: translateX(-50%) translateY(0);
      }
      .rt-ch-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        padding: 6px 8px;
        border-radius: 10px;
        border: 1px solid var(--border-soft, #e6dcc9);
        background: var(--bg-elev, #efe7d8);
        transition: border-color 0.18s ease, box-shadow 0.18s ease;
      }
      .rt-ch-row.is-active-id {
        border-color: var(--accent, #b45309);
        box-shadow: 0 0 0 2px var(--accent-soft, rgba(180,83,9,0.14));
      }
      .rt-ch-row.is-active-en {
        border-color: var(--accent-en, #0f766e);
        box-shadow: 0 0 0 2px var(--accent-en-soft, rgba(15,118,110,0.14));
      }
      .rt-lang-pill {
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.04em;
        padding: 3px 8px;
        border-radius: 7px;
        min-width: 64px;
        text-align: center;
      }
      .rt-lang-pill.id {
        background: var(--accent-soft, rgba(180,83,9,0.14));
        color: var(--accent, #b45309);
      }
      .rt-lang-pill.en {
        background: var(--accent-en-soft, rgba(15,118,110,0.14));
        color: var(--accent-en, #0f766e);
      }
      .rt-ctrl-btn {
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-card, #fcf9f2);
        color: var(--text, #272019);
        border-radius: 8px;
        height: 29px;
        padding: 0 9px;
        font-size: 12px;
        font-weight: 650;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
      }
      .rt-ctrl-btn:hover {
        border-color: var(--accent, #b45309);
      }
      .rt-ctrl-btn.primary-id {
        background: var(--accent, #b45309);
        border-color: var(--accent, #b45309);
        color: #fff;
        min-width: 68px;
      }
      .rt-ctrl-btn.primary-en {
        background: var(--accent-en, #0f766e);
        border-color: var(--accent-en, #0f766e);
        color: #fff;
        min-width: 68px;
      }
      .rt-select {
        border: 1px solid var(--border, #d7cab4);
        background: var(--bg-card, #fcf9f2);
        color: var(--text, #272019);
        border-radius: 8px;
        height: 29px;
        padding: 0 7px;
        font-size: 11.5px;
        max-width: 195px;
      }
      .rt-select.voice-select {
        flex: 1 1 140px;
        min-width: 120px;
      }
      .rt-player-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        font-size: 11.5px;
        color: var(--text-muted, #625444);
        padding: 0 2px;
      }
      .rt-player-status {
        font-weight: 600;
        flex: 1 1 200px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .rt-footer-actions {
        display: flex;
        align-items: center;
        gap: 6px;
      }

      /* Toast */
      .rt-toast {
        position: fixed;
        left: 50%;
        top: 64px;
        transform: translateX(-50%) translateY(-10px);
        opacity: 0;
        pointer-events: none;
        z-index: 95;
        background: var(--text, #272019);
        color: var(--bg, #f6f1e7);
        padding: 7px 14px;
        border-radius: 999px;
        font-size: 12.5px;
        font-weight: 600;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.22);
        transition: opacity 0.18s ease, transform 0.18s ease;
      }
      .rt-toast.show {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }

      @media (max-width: 780px) {
        .rt-para-play,
        .rt-para-play.lang-en {
          left: -10px;
          top: -8px;
          opacity: 0.78;
        }
        .rt-dock {
          right: 10px;
          bottom: 10px;
        }
      }
    `;
    document.head.appendChild(style);
  }

  // --- Indexing Blocks per Language ---
  const blocksByLang = { id: [], en: [] };

  function indexBlocks() {
    const selId =
      "article.chapter .bi-id p, article.chapter .bi-id blockquote, article.chapter .bi-id h2, article.chapter .bi-id h3";
    const selEn =
      "article.chapter .bi-en p, article.chapter .bi-en blockquote, article.chapter .bi-en h2, article.chapter .bi-en h3";

    blocksByLang.id = Array.from(document.querySelectorAll(selId));
    blocksByLang.en = Array.from(document.querySelectorAll(selEn));

    ["id", "en"].forEach((lang) => {
      blocksByLang[lang].forEach((el, idx) => {
        el.dataset.rtLang = lang;
        el.dataset.rtIdx = String(idx);
        el.classList.add("rt-readable");

        if (hasSpeech && !el.querySelector(".rt-para-play")) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "rt-para-play lang-" + lang;
          btn.textContent = "▶";
          btn.title =
            lang === "id"
              ? "Bacakan paragraf ini (Indonesia)"
              : "Read this paragraph (English)";
          btn.setAttribute("aria-label", btn.title);
          btn.setAttribute("data-rt-ui", "1");
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            showPlayer();
            startFromBlock(lang, idx, 0);
          });
          el.appendChild(btn);
        }
      });
    });
  }

  function getSpeakableText(el) {
    if (!el) return "";
    const clone = el.cloneNode(true);
    clone
      .querySelectorAll("a.fn-ref, sup, .rt-para-play, [data-rt-ui]")
      .forEach((n) => n.remove());
    return (clone.textContent || "").replace(/\s+/g, " ").trim();
  }

  function isElementVisible(el) {
    if (!el) return false;
    return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  // --- Toast ---
  let toastEl = null;
  let toastTimer = null;

  function showToast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "rt-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove("show");
    }, TOAST_DURATION_MS);
  }

  // --- Word Wrapping & Hybrid Pacing ---
  let activeLang = "id"; // "id" | "en"
  let ttsState = "idle"; // "idle" | "playing" | "paused"
  let playSessionId = 0;

  const lastBlockIdx = { id: -1, en: -1 };
  const lastChunkIdx = { id: 0, en: 0 };

  let currentChunks = [];
  let wrappedEl = null;
  let speakingEl = null;
  let speakingRowEl = null;
  let wordTimer = null;
  let activeWordSpanIdx = -1;
  let msPerWeightBase = { id: 72, en: 66 };

  function stopWordTimer() {
    if (wordTimer) {
      clearInterval(wordTimer);
      wordTimer = null;
    }
  }

  function clearWordClasses() {
    if (!wrappedEl) return;
    wrappedEl
      .querySelectorAll(".rt-w-active, .rt-w-active-en, .rt-w-spoken, .rt-w-spoken-en")
      .forEach((s) =>
        s.classList.remove(
          "rt-w-active",
          "rt-w-active-en",
          "rt-w-spoken",
          "rt-w-spoken-en"
        )
      );
    activeWordSpanIdx = -1;
  }

  function unwrapParagraphWords(el) {
    if (!el) return;
    const spans = el.querySelectorAll("span.rt-w");
    spans.forEach((span) => {
      const parent = span.parentNode;
      if (!parent) return;
      while (span.firstChild) {
        parent.insertBefore(span.firstChild, span);
      }
      parent.removeChild(span);
    });
    try {
      el.normalize();
    } catch (_) {}
    if (wrappedEl === el) {
      wrappedEl = null;
      activeWordSpanIdx = -1;
    }
  }

  function calcWordWeight(raw) {
    const clean = (raw || "").trim();
    const len = clean.length;
    let w = 2.0 + Math.min(len, 18) * 0.55;
    if (/[.!?]["”’')\]]*$/.test(clean)) w += 5.2;
    else if (/[;:—–]["”’')\]]*$/.test(clean)) w += 3.5;
    else if (/,["”’')\]]*$/.test(clean)) w += 2.3;
    return w;
  }

  function wrapParagraphWords(el) {
    if (wrappedEl && wrappedEl !== el) {
      unwrapParagraphWords(wrappedEl);
    }
    if (wrappedEl === el) {
      unwrapParagraphWords(el);
    }

    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest("a.fn-ref, sup, .rt-para-play, [data-rt-ui]")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const textNodes = [];
    let n;
    while ((n = walker.nextNode())) {
      textNodes.push(n);
    }

    const wordEntries = [];
    textNodes.forEach((tn) => {
      const val = tn.nodeValue;
      const frag = document.createDocumentFragment();
      const parts = val.split(/(\s+)/);
      parts.forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(part));
        } else {
          const span = document.createElement("span");
          span.className = "rt-w";
          span.textContent = part;
          frag.appendChild(span);
          wordEntries.push({
            span,
            text: part,
            weight: calcWordWeight(part),
          });
        }
      });
      if (tn.parentNode) {
        tn.parentNode.replaceChild(frag, tn);
      }
    });

    wrappedEl = el;
    return { wordEntries };
  }

  function buildWordChunks(wordEntries, maxLen) {
    const chunks = [];
    let group = [];
    let len = 0;

    function flushGroup() {
      if (!group.length) return;
      let text = "";
      const offsets = [];
      group.forEach((w, i) => {
        if (i > 0) text += " ";
        const start = text.length;
        text += w.text;
        offsets.push({
          start,
          end: text.length,
          span: w.span,
          weight: w.weight,
        });
      });
      chunks.push({ text, words: offsets });
      group = [];
      len = 0;
    }

    wordEntries.forEach((w) => {
      const addLen = (group.length ? 1 : 0) + w.text.length;
      if (group.length && len + addLen > maxLen) {
        flushGroup();
      }
      group.push(w);
      len += addLen;
      if (len >= maxLen * 0.65 && /[.!?]["”’')\]]*$/.test(w.text)) {
        flushGroup();
      }
    });
    flushGroup();
    return chunks;
  }

  function applySpeakingHighlight(el, lang) {
    if (speakingEl) {
      speakingEl.classList.remove("rt-speaking", "rt-speaking-en");
    }
    if (speakingRowEl) {
      speakingRowEl.classList.remove("bi-speaking-row", "bi-speaking-row-en");
    }
    speakingEl = el || null;
    speakingRowEl = el ? el.closest(".bi-row") : null;

    if (speakingEl) {
      speakingEl.classList.add(lang === "en" ? "rt-speaking-en" : "rt-speaking");
    }
    if (speakingRowEl) {
      speakingRowEl.classList.add(
        lang === "en" ? "bi-speaking-row-en" : "bi-speaking-row"
      );
    }
  }

  // --- Voices (Strict Separation: ID vs EN) ---
  let availableVoices = [];
  const selectedVoice = { id: null, en: null };

  function isIdVoice(v) {
    const l = (v && v.lang ? v.lang : "").toLowerCase();
    return l.startsWith("id-") || l.startsWith("id_") || l === "id";
  }

  function isEnVoice(v) {
    const l = (v && v.lang ? v.lang : "").toLowerCase();
    return l.startsWith("en-") || l.startsWith("en_") || l === "en";
  }

  function pickPreferredIdVoice(voices) {
    if (!voices.length) return null;
    if (ttsPrefs.voiceId) {
      const saved = voices.find((v) => v.name === ttsPrefs.voiceId);
      if (saved) return saved;
    }
    const damayantiEnh = voices.find(
      (v) =>
        /damayanti/i.test(v.name) &&
        (/enhanced|premium/i.test(v.name) || /enhanced|premium/i.test(v.voiceURI || ""))
    );
    if (damayantiEnh) return damayantiEnh;
    const damayanti = voices.find((v) => /damayanti/i.test(v.name));
    if (damayanti) return damayanti;
    const anyId = voices.find(isIdVoice);
    return anyId || voices[0];
  }

  function pickPreferredEnVoice(voices) {
    if (!voices.length) return null;
    if (ttsPrefs.voiceEn) {
      const saved = voices.find((v) => v.name === ttsPrefs.voiceEn);
      if (saved) return saved;
    }
    const enVoices = voices.filter(isEnVoice);
    const pool = enVoices.length ? enVoices : voices;

    // Prefer Enhanced/Premium macOS natural voices (Samantha, Daniel, Karen, Alex, Zoe, Ava, Aaron)
    const preferredNames = [
      /samantha.*(enhanced|premium)/i,
      /daniel.*(enhanced|premium)/i,
      /ava.*(enhanced|premium)/i,
      /zoe.*(enhanced|premium)/i,
      /karen.*(enhanced|premium)/i,
      /alex/i,
      /samantha/i,
      /daniel/i,
      /karen/i,
      /moira/i,
      /google us english/i,
    ];
    for (const rx of preferredNames) {
      const hit = pool.find((v) => rx.test(v.name) || rx.test(v.voiceURI || ""));
      if (hit) return hit;
    }
    return pool[0];
  }

  function refreshVoices() {
    if (!hasSpeech) return;
    availableVoices = synth.getVoices() || [];
    if (!availableVoices.length) return;
    selectedVoice.id = pickPreferredIdVoice(availableVoices);
    selectedVoice.en = pickPreferredEnVoice(availableVoices);
    populateVoiceSelects();
    if (ttsState === "idle") updatePlayerUI();
  }

  // --- Core TTS Engine with Strict Mutual Exclusion ---
  function findNextSpeakableIndex(lang, startIdx, step) {
    const list = blocksByLang[lang] || [];
    const dir = step >= 0 ? 1 : -1;
    let i = startIdx;
    while (i >= 0 && i < list.length) {
      if (getSpeakableText(list[i]).length > 0 && isElementVisible(list[i])) {
        return i;
      }
      i += dir;
    }
    return -1;
  }

  function findViewportBlock(lang) {
    const list = blocksByLang[lang] || [];
    const targetY = window.innerHeight * 0.25;
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (!isElementVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom < 0) continue;
      const dist = Math.abs(rect.top - targetY);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
      if (rect.top > window.innerHeight) break;
    }
    return best >= 0 ? best : 0;
  }

  function getDefaultStartIndex(lang) {
    if (lastBlockIdx[lang] >= 0 && lastBlockIdx[lang] < blocksByLang[lang].length) {
      const idx = findNextSpeakableIndex(lang, lastBlockIdx[lang], 1);
      if (idx !== -1) return idx;
    }
    const vpIdx = findViewportBlock(lang);
    const idx = findNextSpeakableIndex(lang, vpIdx, 1);
    return idx !== -1 ? idx : findNextSpeakableIndex(lang, 0, 1);
  }

  function getChapterLabel(lang, idx) {
    const list = blocksByLang[lang] || [];
    if (idx < 0 || idx >= list.length) return "";
    const art = list[idx].closest("article.chapter");
    const ch = art ? art.dataset.chapter || "" : "";
    return ch ? "Bab " + ch : "Teks";
  }

  function speakCurrentChunk(sessionId, lang) {
    if (sessionId !== playSessionId) return;
    const chunkIdx = lastChunkIdx[lang];
    const chunk = currentChunks[chunkIdx];
    if (!chunk) {
      if (ttsPrefs.continuous) {
        const nextIdx = findNextSpeakableIndex(lang, lastBlockIdx[lang] + 1, 1);
        if (nextIdx !== -1) {
          startFromBlock(lang, nextIdx, 0);
          return;
        }
      }
      stopTts(
        lang === "id"
          ? "Selesai membaca (Indonesia)"
          : "Finished reading (English)"
      );
      return;
    }

    const utter = new SpeechSynthesisUtterance(chunk.text);
    const voice = selectedVoice[lang];
    const rate = lang === "id" ? ttsPrefs.rateId : ttsPrefs.rateEn;
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang || (lang === "id" ? "id-ID" : "en-US");
    } else {
      utter.lang = lang === "id" ? "id-ID" : "en-US";
    }
    utter.rate = rate;

    const words = chunk.words;
    const activeCls = lang === "en" ? "rt-w-active-en" : "rt-w-active";
    const spokenCls = lang === "en" ? "rt-w-spoken-en" : "rt-w-spoken";

    function highlightWord(idx) {
      if (idx < 0 || idx >= words.length) return;
      if (activeWordSpanIdx === idx) return;
      for (let i = 0; i < words.length; i++) {
        const sp = words[i].span;
        if (i < idx) {
          sp.classList.remove(activeCls);
          sp.classList.add(spokenCls);
        } else if (i === idx) {
          sp.classList.remove(spokenCls);
          sp.classList.add(activeCls);
        } else {
          sp.classList.remove(activeCls, spokenCls);
        }
      }
      activeWordSpanIdx = idx;
    }

    // Build cumulative weight timeline for adaptive pacing
    let totalW = 0;
    const cumW = words.map((w) => {
      const startW = totalW;
      totalW += w.weight;
      return { startW, endW: totalW };
    });

    const startTime = performance.now();
    let baseOffsetMs = 0;
    let boundarySnapped = false;

    stopWordTimer();
    highlightWord(0);

    wordTimer = setInterval(() => {
      if (sessionId !== playSessionId || ttsState !== "playing") {
        stopWordTimer();
        return;
      }
      const elapsed = performance.now() - startTime + baseOffsetMs;
      const msPerW = msPerWeightBase[lang] / Math.max(0.5, rate);
      const targetW = elapsed / msPerW;
      let idx = 0;
      for (let i = 0; i < cumW.length; i++) {
        if (targetW >= cumW[i].startW) idx = i;
        else break;
      }
      if (!boundarySnapped || idx >= activeWordSpanIdx) {
        highlightWord(idx);
      }
    }, 50);

    utter.onboundary = (e) => {
      if (sessionId !== playSessionId) return;
      if (typeof e.charIndex !== "number") return;
      const ci = e.charIndex;
      for (let i = 0; i < words.length; i++) {
        if (ci >= words[i].start && ci <= words[i].end) {
          boundarySnapped = true;
          highlightWord(i);
          const msPerW = msPerWeightBase[lang] / Math.max(0.5, rate);
          const expectedMs = cumW[i].startW * msPerW;
          baseOffsetMs = expectedMs - (performance.now() - startTime);
          break;
        }
      }
    };

    utter.onend = () => {
      if (sessionId !== playSessionId) return;
      stopWordTimer();
      const actualMs = performance.now() - startTime;
      if (totalW > 3 && actualMs > 250) {
        const observed = (actualMs * rate) / totalW;
        const clamped = Math.max(35, Math.min(130, observed));
        msPerWeightBase[lang] = msPerWeightBase[lang] * 0.7 + clamped * 0.3;
      }
      words.forEach((w) => {
        w.span.classList.remove(activeCls);
        w.span.classList.add(spokenCls);
      });
      lastChunkIdx[lang] = chunkIdx + 1;
      speakCurrentChunk(sessionId, lang);
    };

    utter.onerror = () => {
      if (sessionId !== playSessionId) return;
      stopWordTimer();
      stopTts("TTS terhenti");
    };

    try {
      synth.speak(utter);
    } catch (_) {
      stopTts("Gagal memulai TTS");
    }
  }

  function ensureLanguageVisible(lang) {
    const view = document.documentElement.getAttribute("data-view") || "compare";
    if (lang === "id" && view === "en") {
      document.documentElement.setAttribute("data-view", "compare");
      document
        .querySelectorAll("[data-view-set]")
        .forEach((b) =>
          b.classList.toggle("active", b.dataset.viewSet === "compare")
        );
      showToast("⚖️ Tampilan dibuka ke Bandingkan (ID | EN)");
    } else if (lang === "en" && view === "id") {
      document.documentElement.setAttribute("data-view", "compare");
      document
        .querySelectorAll("[data-view-set]")
        .forEach((b) =>
          b.classList.toggle("active", b.dataset.viewSet === "compare")
        );
      showToast("⚖️ Tampilan dibuka ke Bandingkan (ID | EN)");
    }
  }

  function startFromBlock(lang, idx, startChunk) {
    if (!hasSpeech) {
      showToast("⚠️ Browser tidak mendukung Web Speech TTS");
      return;
    }
    ensureLanguageVisible(lang);

    const targetIdx = findNextSpeakableIndex(lang, idx, 1);
    if (targetIdx === -1) {
      showToast(
        lang === "id"
          ? "Tidak ada teks Indonesia untuk dibacakan"
          : "No English text available to read"
      );
      return;
    }

    // MUTUAL EXCLUSION: Batalkan & bersihkan sesi bahasa sebelumnya (jika ada)
    const switchedLang = activeLang !== lang && ttsState === "playing";
    playSessionId++;
    const sessionId = playSessionId;
    stopWordTimer();
    try {
      synth.cancel();
    } catch (_) {}
    unwrapParagraphWords(wrappedEl);

    activeLang = lang;
    const el = blocksByLang[lang][targetIdx];
    const { wordEntries } = wrapParagraphWords(el);
    const chunks = buildWordChunks(wordEntries, MAX_CHUNK_LEN);
    if (!chunks.length) {
      unwrapParagraphWords(el);
      return;
    }

    lastBlockIdx[lang] = targetIdx;
    currentChunks = chunks;
    lastChunkIdx[lang] = Math.max(0, Math.min(startChunk || 0, chunks.length - 1));
    ttsState = "playing";

    el.scrollIntoView({ behavior: "smooth", block: "center" });
    applySpeakingHighlight(el, lang);
    savePin(el, lang);
    updatePlayerUI();

    if (switchedLang) {
      showToast(
        lang === "id"
          ? "🇮🇩 Beralih ke TTS Indonesia (English dihentikan)"
          : "🇬🇧 Switched to English TTS (Indonesia stopped)"
      );
    }

    speakCurrentChunk(sessionId, lang);
  }

  function pauseTts() {
    if (!hasSpeech) return;
    playSessionId++;
    stopWordTimer();
    try {
      synth.cancel();
    } catch (_) {}
    unwrapParagraphWords(wrappedEl);
    if (ttsState === "playing") {
      ttsState = "paused";
      updatePlayerUI();
    }
  }

  function stopTts(customStatus) {
    if (!hasSpeech) return;
    playSessionId++;
    stopWordTimer();
    try {
      synth.cancel();
    } catch (_) {}
    unwrapParagraphWords(wrappedEl);
    ttsState = "idle";
    lastChunkIdx[activeLang] = 0;
    applySpeakingHighlight(null, activeLang);
    updatePlayerUI(customStatus);
  }

  function toggleLangPlay(lang) {
    if (!hasSpeech) {
      showToast("⚠️ Browser tidak mendukung Web Speech TTS");
      return;
    }
    showPlayer();
    if (activeLang === lang && ttsState === "playing") {
      pauseTts();
    } else if (activeLang === lang && ttsState === "paused" && lastBlockIdx[lang] >= 0) {
      startFromBlock(lang, lastBlockIdx[lang], lastChunkIdx[lang]);
    } else {
      // Mutual exclusion: langsung ambil alih ke bahasa `lang`
      // Jika bahasa lain sedang aktif di paragraf X, sinkronkan ke paragraf pasangan yang sama!
      let startIdx = getDefaultStartIndex(lang);
      if (
        activeLang !== lang &&
        lastBlockIdx[activeLang] >= 0 &&
        blocksByLang[activeLang][lastBlockIdx[activeLang]]
      ) {
        const pairRow = blocksByLang[activeLang][lastBlockIdx[activeLang]].closest(".bi-row");
        if (pairRow) {
          const twin = pairRow.querySelector(
            lang === "id"
              ? ".bi-id [data-rt-idx]"
              : ".bi-en [data-rt-idx]"
          );
          if (twin && twin.dataset.rtIdx !== undefined) {
            startIdx = parseInt(twin.dataset.rtIdx, 10);
          }
        }
      }
      startFromBlock(lang, startIdx, 0);
    }
  }

  function stepParagraph(lang, delta) {
    const list = blocksByLang[lang] || [];
    if (!list.length) return;
    const base = lastBlockIdx[lang] >= 0 ? lastBlockIdx[lang] : getDefaultStartIndex(lang);
    const target = findNextSpeakableIndex(lang, base + delta, delta);
    if (target === -1) {
      showToast(delta < 0 ? "Sudah di paragraf awal" : "Sudah di paragraf terakhir");
      return;
    }
    startFromBlock(lang, target, 0);
  }

  // --- Pin / Progress ---
  function savePin(el, lang) {
    if (!el) return;
    const art = el.closest("article.chapter");
    saveState({
      pin: {
        lang,
        idx: parseInt(el.dataset.rtIdx || "0", 10),
        chapter: art ? art.dataset.chapter || "" : "",
        scrollY: Math.round(window.scrollY),
        updatedAt: Date.now(),
      },
    });
  }

  // --- Player & Dock UI ---
  let playerEl = null;
  let statusEl = null;
  let modeToggleBtn = null;
  let jumpDockBtn = null;
  const ui = {
    id: { row: null, playBtn: null, voiceSel: null, rateSel: null, dockBtn: null },
    en: { row: null, playBtn: null, voiceSel: null, rateSel: null, dockBtn: null },
  };

  function populateVoiceSelects() {
    // ID Voice Select
    if (ui.id.voiceSel) {
      ui.id.voiceSel.innerHTML = "";
      const ids = availableVoices.filter(isIdVoice);
      const others = availableVoices.filter((v) => !isIdVoice(v));
      if (ids.length) {
        const og = document.createElement("optgroup");
        og.label = "Suara Indonesia (id-ID)";
        ids.forEach((v) => {
          const o = document.createElement("option");
          o.value = v.name;
          o.textContent = v.name;
          og.appendChild(o);
        });
        ui.id.voiceSel.appendChild(og);
      }
      if (others.length) {
        const og = document.createElement("optgroup");
        og.label = "Lainnya";
        others.forEach((v) => {
          const o = document.createElement("option");
          o.value = v.name;
          o.textContent = v.name + (v.lang ? " (" + v.lang + ")" : "");
          og.appendChild(o);
        });
        ui.id.voiceSel.appendChild(og);
      }
      if (selectedVoice.id) ui.id.voiceSel.value = selectedVoice.id.name;
    }

    // EN Voice Select
    if (ui.en.voiceSel) {
      ui.en.voiceSel.innerHTML = "";
      const ens = availableVoices.filter(isEnVoice);
      const others = availableVoices.filter((v) => !isEnVoice(v));
      if (ens.length) {
        const og = document.createElement("optgroup");
        og.label = "English Voices (en-US / en-GB)";
        ens.forEach((v) => {
          const o = document.createElement("option");
          o.value = v.name;
          o.textContent = v.name + (v.lang ? " (" + v.lang + ")" : "");
          og.appendChild(o);
        });
        ui.en.voiceSel.appendChild(og);
      }
      if (others.length) {
        const og = document.createElement("optgroup");
        og.label = "Other Voices";
        others.forEach((v) => {
          const o = document.createElement("option");
          o.value = v.name;
          o.textContent = v.name + (v.lang ? " (" + v.lang + ")" : "");
          og.appendChild(o);
        });
        ui.en.voiceSel.appendChild(og);
      }
      if (selectedVoice.en) ui.en.voiceSel.value = selectedVoice.en.name;
    }
  }

  function updatePlayerUI(customStatus) {
    const idPlaying = ttsState === "playing" && activeLang === "id";
    const enPlaying = ttsState === "playing" && activeLang === "en";

    if (ui.id.playBtn) {
      ui.id.playBtn.textContent = idPlaying ? "⏸ ID" : "▶ ID";
    }
    if (ui.en.playBtn) {
      ui.en.playBtn.textContent = enPlaying ? "⏸ EN" : "▶ EN";
    }
    if (ui.id.row) {
      ui.id.row.classList.toggle("is-active-id", activeLang === "id" && ttsState !== "idle");
    }
    if (ui.en.row) {
      ui.en.row.classList.toggle("is-active-en", activeLang === "en" && ttsState !== "idle");
    }
    if (ui.id.dockBtn) {
      ui.id.dockBtn.classList.toggle("active-id", idPlaying);
      ui.id.dockBtn.textContent = idPlaying ? "⏸ TTS ID" : "🇮🇩 TTS ID";
    }
    if (ui.en.dockBtn) {
      ui.en.dockBtn.classList.toggle("active-en", enPlaying);
      ui.en.dockBtn.textContent = enPlaying ? "⏸ TTS EN" : "🇬🇧 TTS EN";
    }
    if (ui.id.rateSel) ui.id.rateSel.value = String(ttsPrefs.rateId);
    if (ui.en.rateSel) ui.en.rateSel.value = String(ttsPrefs.rateEn);

    if (modeToggleBtn) {
      modeToggleBtn.textContent = ttsPrefs.continuous ? "🔁 Kontinu" : "1️⃣ 1 Paragraf";
    }

    if (statusEl) {
      if (customStatus) {
        statusEl.textContent = customStatus;
      } else if (ttsState === "playing") {
        const idx = lastBlockIdx[activeLang];
        const total = blocksByLang[activeLang].length;
        const flag = activeLang === "id" ? "🇮🇩 Membaca ID" : "🇬🇧 Reading EN";
        statusEl.textContent =
          flag + " · " + getChapterLabel(activeLang, idx) + " · Blok " + (idx + 1) + "/" + total;
      } else if (ttsState === "paused") {
        const idx = lastBlockIdx[activeLang];
        const flag = activeLang === "id" ? "🇮🇩 Dijeda (ID)" : "🇬🇧 Paused (EN)";
        statusEl.textContent = flag + " · " + getChapterLabel(activeLang, idx) + " · Blok " + (idx + 1);
      } else {
        const vId = selectedVoice.id ? selectedVoice.id.name : "Default";
        const vEn = selectedVoice.en ? selectedVoice.en.name : "Default";
        statusEl.textContent = "Siap (1 kanal aktif) · ID: " + vId + " | EN: " + vEn;
      }
    }
  }

  function buildChannelRow(lang) {
    const isId = lang === "id";
    const row = document.createElement("div");
    row.className = "rt-ch-row";

    const pill = document.createElement("span");
    pill.className = "rt-lang-pill " + lang;
    pill.textContent = isId ? "🇮🇩 ID" : "🇬🇧 EN";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "rt-ctrl-btn";
    prevBtn.textContent = "⏮";
    prevBtn.title = isId ? "Paragraf ID sebelumnya" : "Previous EN paragraph";
    prevBtn.addEventListener("click", () => stepParagraph(lang, -1));

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "rt-ctrl-btn " + (isId ? "primary-id" : "primary-en");
    playBtn.textContent = isId ? "▶ ID" : "▶ EN";
    playBtn.title = isId
      ? "Putar/Jeda TTS Indonesia (otomatis hentikan English)"
      : "Play/Pause English TTS (auto-stops Indonesia)";
    playBtn.addEventListener("click", () => toggleLangPlay(lang));

    const stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "rt-ctrl-btn";
    stopBtn.textContent = "⏹";
    stopBtn.title = "Hentikan TTS";
    stopBtn.addEventListener("click", () => stopTts());

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "rt-ctrl-btn";
    nextBtn.textContent = "⏭";
    nextBtn.title = isId ? "Paragraf ID berikutnya" : "Next EN paragraph";
    nextBtn.addEventListener("click", () => stepParagraph(lang, 1));

    const rateSel = document.createElement("select");
    rateSel.className = "rt-select";
    rateSel.title = isId ? "Kecepatan baca ID" : "English reading speed";
    RATE_PRESETS.forEach((r) => {
      const opt = document.createElement("option");
      opt.value = String(r);
      opt.textContent = r.toFixed(r % 1 === 0 ? 1 : r === 1.15 || r === 1.75 ? 2 : 1) + "x";
      rateSel.appendChild(opt);
    });
    rateSel.value = String(isId ? ttsPrefs.rateId : ttsPrefs.rateEn);
    rateSel.addEventListener("change", () => {
      const val = parseFloat(rateSel.value) || 1.0;
      if (isId) ttsPrefs.rateId = val;
      else ttsPrefs.rateEn = val;
      saveTtsPrefs();
      if (ttsState === "playing" && activeLang === lang && lastBlockIdx[lang] >= 0) {
        startFromBlock(lang, lastBlockIdx[lang], lastChunkIdx[lang]);
      }
    });

    const voiceSel = document.createElement("select");
    voiceSel.className = "rt-select voice-select";
    voiceSel.title = isId ? "Pilih suara Indonesia" : "Select English voice";
    voiceSel.addEventListener("change", () => {
      const chosen = availableVoices.find((v) => v.name === voiceSel.value);
      if (chosen) {
        selectedVoice[lang] = chosen;
        if (isId) ttsPrefs.voiceId = chosen.name;
        else ttsPrefs.voiceEn = chosen.name;
        saveTtsPrefs();
        if (ttsState === "playing" && activeLang === lang && lastBlockIdx[lang] >= 0) {
          startFromBlock(lang, lastBlockIdx[lang], lastChunkIdx[lang]);
        } else {
          updatePlayerUI();
        }
      }
    });

    row.append(pill, prevBtn, playBtn, stopBtn, nextBtn, rateSel, voiceSel);
    ui[lang].row = row;
    ui[lang].playBtn = playBtn;
    ui[lang].rateSel = rateSel;
    ui[lang].voiceSel = voiceSel;
    return row;
  }

  function buildPlayer() {
    if (playerEl || !hasSpeech) return;
    playerEl = document.createElement("div");
    playerEl.className = "rt-player";
    playerEl.setAttribute("role", "region");
    playerEl.setAttribute("aria-label", "Pemutar TTS Bilingual Indonesia & English");

    const idRow = buildChannelRow("id");
    const enRow = buildChannelRow("en");

    const footer = document.createElement("div");
    footer.className = "rt-player-footer";

    statusEl = document.createElement("div");
    statusEl.className = "rt-player-status";

    const actions = document.createElement("div");
    actions.className = "rt-footer-actions";

    modeToggleBtn = document.createElement("button");
    modeToggleBtn.type = "button";
    modeToggleBtn.className = "rt-ctrl-btn";
    modeToggleBtn.addEventListener("click", () => {
      ttsPrefs.continuous = !ttsPrefs.continuous;
      saveTtsPrefs();
      updatePlayerUI();
      showToast(ttsPrefs.continuous ? "🔁 Mode Kontinu aktif" : "1️⃣ Mode 1 Paragraf aktif");
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "rt-ctrl-btn";
    closeBtn.textContent = "✕ Tutup";
    closeBtn.title = "Tutup player & hentikan audio";
    closeBtn.addEventListener("click", () => {
      stopTts();
      playerEl.classList.remove("show");
    });

    actions.append(modeToggleBtn, closeBtn);
    footer.append(statusEl, actions);

    playerEl.append(idRow, enRow, footer);
    document.body.appendChild(playerEl);

    refreshVoices();
    updatePlayerUI();
  }

  function showPlayer() {
    if (!hasSpeech) return;
    if (!playerEl) buildPlayer();
    playerEl.classList.add("show");
    refreshVoices();
    updatePlayerUI();
  }

  function updateJumpButton() {
    if (!jumpDockBtn) return;
    jumpDockBtn.style.display = state.pin ? "inline-flex" : "none";
  }

  function buildDock() {
    const dock = document.createElement("div");
    dock.className = "rt-dock";
    dock.setAttribute("data-rt-ui", "1");

    if (hasSpeech) {
      const btnId = document.createElement("button");
      btnId.type = "button";
      btnId.className = "rt-dock-btn";
      btnId.textContent = "🇮🇩 TTS ID";
      btnId.title = "Putar / Jeda TTS Bahasa Indonesia";
      btnId.addEventListener("click", () => toggleLangPlay("id"));
      ui.id.dockBtn = btnId;

      const btnEn = document.createElement("button");
      btnEn.type = "button";
      btnEn.className = "rt-dock-btn";
      btnEn.textContent = "🇬🇧 TTS EN";
      btnEn.title = "Play / Pause English TTS";
      btnEn.addEventListener("click", () => toggleLangPlay("en"));
      ui.en.dockBtn = btnEn;

      const btnPanel = document.createElement("button");
      btnPanel.type = "button";
      btnPanel.className = "rt-dock-btn";
      btnPanel.textContent = "🎛️ Panel TTS";
      btnPanel.title = "Buka/tutup panel pengaturan suara ID & EN";
      btnPanel.addEventListener("click", () => {
        if (playerEl && playerEl.classList.contains("show")) {
          playerEl.classList.remove("show");
        } else {
          showPlayer();
        }
      });

      dock.append(btnId, btnEn, btnPanel);
    }

    jumpDockBtn = document.createElement("button");
    jumpDockBtn.type = "button";
    jumpDockBtn.className = "rt-dock-btn";
    jumpDockBtn.textContent = "📌 Posisi Terakhir";
    jumpDockBtn.addEventListener("click", () => {
      if (!state.pin) return;
      const list = blocksByLang[state.pin.lang] || blocksByLang.id;
      const el = list[state.pin.idx];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        showToast("📌 Lompat ke Bab " + (state.pin.chapter || "") + " (" + state.pin.lang.toUpperCase() + ")");
      } else {
        window.scrollTo({ top: state.pin.scrollY || 0, behavior: "smooth" });
      }
    });
    dock.appendChild(jumpDockBtn);
    document.body.appendChild(dock);
    updateJumpButton();
  }

  // --- Listeners ---
  function handleViewChange(e) {
    const view = e && e.detail ? e.detail.view : "";
    if (ttsState === "playing") {
      if (view === "id" && activeLang === "en") {
        stopTts("TTS English dihentikan (tampilan Indonesia)");
      } else if (view === "en" && activeLang === "id") {
        stopTts("TTS Indonesia dihentikan (tampilan English)");
      }
    }
  }

  function handleKeyDown(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target && e.target.tagName ? e.target.tagName : "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || (e.target && e.target.isContentEditable)) {
      return;
    }
    const k = (e.key || "").toLowerCase();
    if (k === "1" && !e.repeat) {
      e.preventDefault();
      toggleLangPlay("id");
    } else if (k === "2" && !e.repeat) {
      e.preventDefault();
      toggleLangPlay("en");
    } else if (k === "s" && !e.repeat) {
      e.preventDefault();
      toggleLangPlay(activeLang);
    } else if (k === "d" && !e.repeat) {
      e.preventDefault();
      stopTts();
    } else if (k === "a" && !e.repeat) {
      e.preventDefault();
      showPlayer();
      stepParagraph(activeLang, -1);
    } else if (k === "f" && !e.repeat) {
      e.preventDefault();
      showPlayer();
      stepParagraph(activeLang, 1);
    }
  }

  function init() {
    injectStyles();
    indexBlocks();
    buildDock();

    if (hasSpeech) {
      refreshVoices();
      if (typeof synth.addEventListener === "function") {
        synth.addEventListener("voiceschanged", refreshVoices);
      } else {
        synth.onvoiceschanged = refreshVoices;
      }
    }

    window.addEventListener("bilingual:viewchange", handleViewChange);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("beforeunload", () => {
      if (hasSpeech) {
        try { synth.cancel(); } catch (_) {}
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
