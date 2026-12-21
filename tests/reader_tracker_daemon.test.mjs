import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const READER_REPO = path.resolve(__dirname, "..");
const DAEMON_SCRIPT = path.resolve(
  READER_REPO,
  "..",
  "damayanti-tts-linux",
  "src",
  "damayanti_daemon.py"
);
const TRACKER_SRC = fs.readFileSync(
  path.join(READER_REPO, "reader_tracker.js"),
  "utf8"
);

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth(url, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url + "/health");
      if (res.ok) return await res.json();
    } catch (_) {}
    await sleep(60);
  }
  throw new Error("Timed out waiting for daemon /health at " + url);
}

// --- Minimal DOM Shim supporting TreeWalker, spans, classList, normalize, events ---
class ClassList {
  constructor(el) {
    this.el = el;
    this.set = new Set();
  }
  add(...names) {
    for (const n of names) if (n) this.set.add(n);
  }
  remove(...names) {
    for (const n of names) this.set.delete(n);
  }
  contains(name) {
    return this.set.has(name);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this.set.has(name)) {
        this.set.delete(name);
        return false;
      }
      this.set.add(name);
      return true;
    }
    if (force) this.set.add(name);
    else this.set.delete(name);
    return Boolean(force);
  }
}

class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1
      ? this.parentNode
      : null;
  }
  appendChild(child) {
    if (child.nodeType === 11) {
      for (const c of [...child.childNodes]) {
        this.appendChild(c);
      }
      child.childNodes = [];
      return child;
    }
    if (child.parentNode) {
      const i = child.parentNode.childNodes.indexOf(child);
      if (i !== -1) child.parentNode.childNodes.splice(i, 1);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  replaceChild(newNode, oldNode) {
    const idx = this.childNodes.indexOf(oldNode);
    if (idx === -1) return oldNode;
    if (newNode.nodeType === 11) {
      const items = [...newNode.childNodes];
      newNode.childNodes = [];
      for (const it of items) it.parentNode = this;
      this.childNodes.splice(idx, 1, ...items);
      oldNode.parentNode = null;
      return oldNode;
    }
    if (newNode.parentNode) {
      const oldI = newNode.parentNode.childNodes.indexOf(newNode);
      if (oldI !== -1) newNode.parentNode.childNodes.splice(oldI, 1);
    }
    newNode.parentNode = this;
    this.childNodes[idx] = newNode;
    oldNode.parentNode = null;
    return oldNode;
  }
  remove() {
    if (this.parentNode) {
      const i = this.parentNode.childNodes.indexOf(this);
      if (i !== -1) this.parentNode.childNodes.splice(i, 1);
      this.parentNode = null;
    }
  }
  normalize() {
    const merged = [];
    for (const child of this.childNodes) {
      if (child.nodeType === 3 && merged.length && merged[merged.length - 1].nodeType === 3) {
        merged[merged.length - 1].nodeValue += child.nodeValue;
      } else {
        if (child.nodeType === 1) child.normalize();
        merged.push(child);
      }
    }
    this.childNodes = merged;
  }
  get textContent() {
    if (this.nodeType === 3) return this.nodeValue;
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(val) {
    this.childNodes = [];
    if (val !== "" && val !== null && val !== undefined) {
      this.appendChild(new FakeText(String(val)));
    }
  }
}

class FakeText extends FakeNode {
  constructor(val) {
    super(3);
    this.nodeValue = String(val);
  }
  cloneNode() {
    return new FakeText(this.nodeValue);
  }
}

class FakeFragment extends FakeNode {
  constructor() {
    super(11);
  }
}

function matchesSimpleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  sel = sel.trim();
  const attrMatch = sel.match(/^\[([a-zA-Z0-9_-]+)\]$/);
  if (attrMatch) return el.hasAttribute(attrMatch[1]);
  const tagAndClass = sel.match(/^([a-zA-Z0-9]+)?((?:\.[a-zA-Z0-9_-]+)*)$/);
  if (!tagAndClass) return false;
  const [, tag, classes] = tagAndClass;
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  if (classes) {
    for (const cls of classes.split(".").filter(Boolean)) {
      if (!el.classList.contains(cls)) return false;
    }
  }
  return true;
}

function matchesSelectorList(el, selectorList) {
  return selectorList.split(",").some((part) => {
    const tokens = part.trim().split(/\s+/);
    if (!matchesSimpleSelector(el, tokens[tokens.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (cur && !matchesSimpleSelector(cur, tokens[i])) {
        cur = cur.parentElement;
      }
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  });
}

class FakeElement extends FakeNode {
  constructor(tagName) {
    super(1);
    this.tagName = tagName.toUpperCase();
    this.classList = new ClassList(this);
    this.attrs = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.value = "";
    this.offsetWidth = 100;
  }
  get id() {
    return this.attrs.get("id") || "";
  }
  set id(v) {
    this.attrs.set("id", String(v));
  }
  get className() {
    return [...this.classList.set].join(" ");
  }
  set className(v) {
    this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get innerHTML() {
    return "";
  }
  set innerHTML(_v) {
    this.childNodes = [];
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k === "class") this.className = v;
    if (k.startsWith("data-")) {
      const camel = k
        .slice(5)
        .replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  hasAttribute(k) {
    return this.attrs.has(k);
  }
  removeAttribute(k) {
    this.attrs.delete(k);
    if (k.startsWith("data-")) {
      const camel = k
        .slice(5)
        .replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      delete this.dataset[camel];
    }
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  matches(sel) {
    return matchesSelectorList(this, sel);
  }
  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelectorList(cur, sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const visit = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 1) {
          if (matchesSelectorList(c, sel)) out.push(c);
          visit(c);
        }
      }
    };
    visit(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  cloneNode(deep) {
    const copy = new FakeElement(this.tagName);
    for (const [k, v] of this.attrs.entries()) copy.setAttribute(k, v);
    if (deep) {
      for (const c of this.childNodes) copy.appendChild(c.cloneNode(true));
    }
    return copy;
  }
  getBoundingClientRect() {
    return { top: 200, bottom: 260, left: 0, right: 600, width: 600, height: 60 };
  }
  scrollIntoView() {}
}

class MockAudioBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this._data = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(ch) {
    return this._data[ch];
  }
}

class MockAudioBufferSourceNode {
  constructor(ctx) {
    this.ctx = ctx;
    this.buffer = null;
    this.onended = null;
    this.startedAt = null;
    this.stopped = false;
    this.disconnected = false;
  }
  connect() {}
  disconnect() {
    this.disconnected = true;
  }
  start(when) {
    this.startedAt = when;
    this.ctx.startedSources.push(this);
  }
  stop() {
    this.stopped = true;
    this.ctx.stoppedCount++;
  }
}

class MockAudioContext {
  constructor() {
    this.currentTime = 0;
    this.state = "running";
    this.destination = {};
    this.startedSources = [];
    this.stoppedCount = 0;
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  createBuffer(ch, len, sr) {
    return new MockAudioBuffer(ch, len, sr);
  }
  createBufferSource() {
    return new MockAudioBufferSourceNode(this);
  }
}

function createReaderEnv({
  voices = [],
  daemonUrl = "http://127.0.0.1:59125",
  fetchImpl = globalThis.fetch,
  webSocketImpl = globalThis.WebSocket,
  enableSpeech = true,
  paragraphs = [
    { text: "“Halo” — dunia pembaca buku", footnote: "1" },
    { text: "Paragraf kedua untuk pengujian navigasi.", footnote: null },
  ],
} = {}) {
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  const article = new FakeElement("article");
  article.classList.add("chapter");
  article.setAttribute("id", "bab-1");
  article.setAttribute("data-chapter", "1");

  const header = new FakeElement("header");
  const h2 = new FakeElement("h2");
  h2.classList.add("ch-title");
  h2.textContent = "Bab Pengujian";
  header.appendChild(h2);
  article.appendChild(header);

  const section = new FakeElement("section");
  section.classList.add("prose");
  for (const pData of paragraphs) {
    const p = new FakeElement("p");
    p.appendChild(new FakeText(pData.text));
    if (pData.footnote) {
      const a = new FakeElement("a");
      a.classList.add("fn-ref");
      a.setAttribute("href", "#fn-" + pData.footnote);
      a.textContent = pData.footnote;
      p.appendChild(a);
    }
    section.appendChild(p);
  }
  article.appendChild(section);
  body.appendChild(article);

  const docListeners = new Map();
  const winListeners = new Map();
  const document = {
    readyState: "complete",
    head,
    body,
    documentElement: { scrollHeight: 1200, clientHeight: 800 },
    activeElement: body,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (t) => new FakeText(t),
    createDocumentFragment: () => new FakeFragment(),
    getElementById: (id) => {
      const find = (node) => {
        for (const c of node.childNodes) {
          if (c.nodeType === 1) {
            if (c.id === id) return c;
            const nested = find(c);
            if (nested) return nested;
          }
        }
        return null;
      };
      return find(head) || find(body);
    },
    querySelectorAll: (sel) => [
      ...head.querySelectorAll(sel),
      ...body.querySelectorAll(sel),
    ],
    querySelector: (sel) =>
      head.querySelector(sel) || body.querySelector(sel) || null,
    createTreeWalker(root, _what, filter) {
      const nodes = [];
      const walk = (node) => {
        for (const c of node.childNodes) {
          if (c.nodeType === 3) {
            if (!filter || filter.acceptNode(c) === 1) nodes.push(c);
          } else if (c.nodeType === 1) {
            walk(c);
          }
        }
      };
      walk(root);
      let idx = 0;
      return {
        nextNode() {
          return idx < nodes.length ? nodes[idx++] : null;
        },
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchKey(key, code) {
      const ev = {
        key,
        code,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        repeat: false,
        target: body,
        preventDefault() {},
      };
      for (const fn of docListeners.get("keydown") || []) fn(ev);
    },
  };

  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  const spokenUtterances = [];
  let cancelCount = 0;
  const speechSynthesis = {
    getVoices: () => voices,
    speak(u) {
      spokenUtterances.push(u);
    },
    cancel() {
      cancelCount++;
    },
    addEventListener() {},
  };

  const audioCtxInstances = [];
  class TrackedMockAudioContext extends MockAudioContext {
    constructor() {
      super();
      audioCtxInstances.push(this);
    }
  }

  class MockUtterance {
    constructor(text) {
      this.text = text;
      this.lang = "";
      this.voice = null;
      this.rate = 1;
    }
  }

  const windowObj = {
    location: { pathname: "/book/chapter-1.html" },
    scrollY: 0,
    innerHeight: 800,
    localStorage,
    getSelection: () => ({ isCollapsed: true, toString: () => "" }),
    scrollTo() {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    fetch: fetchImpl,
    WebSocket: webSocketImpl,
    AudioContext: TrackedMockAudioContext,
    RT_DAMAYANTI_DAEMON_URL: daemonUrl,
    __RT_ENABLE_TEST_API__: true,
  };
  if (enableSpeech) {
    windowObj.speechSynthesis = speechSynthesis;
    windowObj.SpeechSynthesisUtterance = MockUtterance;
  }

  const context = {
    window: windowObj,
    document,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    AbortController,
    DataView,
    Int16Array,
    Float32Array,
    ArrayBuffer,
    console,
    performance,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (cb) => setTimeout(cb, 16),
    cancelAnimationFrame: (id) => clearTimeout(id),
    navigator: { sendBeacon: () => true },
  };
  if (enableSpeech) {
    context.SpeechSynthesisUtterance = MockUtterance;
  }
  windowObj.requestAnimationFrame = context.requestAnimationFrame;
  windowObj.cancelAnimationFrame = context.cancelAnimationFrame;

  vm.runInNewContext(TRACKER_SRC, context, { filename: "reader_tracker.js" });

  return {
    api: windowObj.__RT_TEST_API__,
    document,
    window: windowObj,
    spokenUtterances,
    getCancelCount: () => cancelCount,
    getAudioCtx: () => audioCtxInstances[0] || null,
    article,
  };
}

test("unit: pure daemon & highlight helpers", () => {
  const { api } = createReaderEnv({
    voices: [{ name: "Damayanti (Enhanced)", lang: "id-ID", voiceURI: "enhanced" }],
    fetchImpl: () => {
      throw new Error("Should not be called");
    },
  });

  assert.equal(api.bytesToSeconds(44100, 22050), 1);
  assert.ok(Math.abs(api.bytesToSeconds(8192, 22050) - 8192 / 44100) < 1e-6);

  // Build valid 12-byte LE header + 4 Int16 samples
  const buf = new ArrayBuffer(12 + 8);
  const view = new DataView(buf);
  view.setUint32(0, 7, true);
  view.setUint32(4, 8192, true);
  view.setUint32(8, 8, true);
  view.setInt16(12, 1234, true);
  view.setInt16(14, -1234, true);
  const parsed = api.parsePcmFrame(buf);
  assert.equal(parsed.reqId, 7);
  assert.equal(parsed.chunkByteStart, 8192);
  assert.equal(parsed.pcmLen, 8);
  assert.equal(parsed.samples[0], 1234);
  assert.equal(parsed.samples[1], -1234);

  const words = [
    { relStart: 0, relEnd: 5 },
    { relStart: 6, relEnd: 11 },
  ];
  assert.equal(api.findWordIndexForCharOffset(words, 1, 3, 11), 0);
  assert.equal(api.findWordIndexForCharOffset(words, 6, 5, 11), 1);
  assert.equal(api.findWordIndexForCharOffset(words, 5, 1, 11), 1);

  const timeline = [
    { timeSec: 0.0, wordIdx: 0 },
    { timeSec: 0.35, wordIdx: 1 },
    { timeSec: 0.8, wordIdx: 2 },
  ];
  assert.equal(api.resolveActiveWordFromTimeline(timeline, 0.1, 0.015), 0);
  assert.equal(api.resolveActiveWordFromTimeline(timeline, 0.34, 0.015), 1);
  assert.equal(api.resolveActiveWordFromTimeline(timeline, 0.9, 0.015), 2);
});

test("macOS native Damayanti bypasses daemon probe completely", async () => {
  let fetchCalls = 0;
  const env = createReaderEnv({
    voices: [{ name: "Damayanti (Enhanced)", lang: "id-ID", voiceURI: "enhanced" }],
    fetchImpl: () => {
      fetchCalls++;
      return Promise.reject(new Error("Should never probe daemon on macOS"));
    },
  });

  const probed = await env.api.probeDaemonHealth(true);
  assert.equal(probed, false);
  assert.equal(fetchCalls, 0);
  assert.equal(env.api.getState().selectedVoice.name, "Damayanti (Enhanced)");

  env.api.startFromBlock(1, 0);
  assert.equal(env.spokenUtterances.length, 1);
  assert.equal(env.spokenUtterances[0].voice.name, "Damayanti (Enhanced)");
  env.api.stopTts();
});

test("fallback cleanly to browser Web Speech voice when daemon is offline", async () => {
  const env = createReaderEnv({
    voices: [{ name: "Microsoft Gadis", lang: "id-ID", voiceURI: "gadis" }],
    fetchImpl: () => Promise.reject(new Error("ECONNREFUSED")),
  });

  const probed = await env.api.probeDaemonHealth(true);
  assert.equal(probed, false);
  assert.equal(env.api.getState().daemonVoice, null);
  assert.equal(env.api.getState().selectedVoice.name, "Microsoft Gadis");

  env.api.startFromBlock(1, 0);
  assert.equal(env.spokenUtterances.length, 1);
  assert.equal(env.spokenUtterances[0].voice.name, "Microsoft Gadis");
  env.api.stopTts();
});

test("E2E: live Python mock daemon ↔ reader_tracker.js WebSocket + Web Audio + highlight sync", async () => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn(
    "python3",
    [DAEMON_SCRIPT, "--mock", "--port", String(port), "--chunk-delay", "0.005"],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  try {
    const health = await waitForHealth(baseUrl);
    assert.equal(health.status, "ok");
    assert.equal(health.mode, "mock");

    const env = createReaderEnv({
      voices: [{ name: "Generic Voice", lang: "en-US", voiceURI: "generic" }],
      daemonUrl: baseUrl,
      fetchImpl: globalThis.fetch,
      webSocketImpl: globalThis.WebSocket,
    });

    const detected = await env.api.probeDaemonHealth(true);
    assert.equal(detected, true);
    assert.equal(env.api.getState().selectedVoice.name, "Damayanti (Lokal · Mock)");

    // Start speaking paragraph index 1 ("“Halo” — dunia pembaca buku" with footnote 1 skipped)
    env.api.showPlayer();
    env.api.startFromBlock(1, 0);

    // Wait for WebSocket PCM chunks & word markers to arrive
    let audioCtx = null;
    for (let i = 0; i < 60; i++) {
      audioCtx = env.getAudioCtx();
      if (audioCtx && audioCtx.startedSources.length >= 2) break;
      await sleep(25);
    }
    assert.ok(audioCtx, "AudioContext should have been created");
    assert.ok(audioCtx.startedSources.length >= 1, "PCM chunks should be scheduled");
    assert.equal(audioCtx.startedSources[0].buffer.sampleRate, 22050);
    assert.ok(env.api.getState().chunkWordCount >= 4, ".rt-w-chunk spans should be wrapped");
    assert.equal(env.spokenUtterances.length, 0, "Should NOT use Web Speech API when daemon is active");

    // Advance mock AudioContext time and confirm .rt-w-active advances across words
    const seenWords = new Set();
    for (let t = 0.0; t <= 1.8; t += 0.12) {
      audioCtx.currentTime = t;
      await sleep(35);
      const w = env.api.getState().activeWordText;
      if (w) seenWords.add(w);
    }
    assert.ok(
      seenWords.size >= 2,
      `Expected active highlight to advance across multiple words, saw: ${[...seenWords].join(", ")}`
    );

    // Test pause (S) -> resume (S)
    env.document.dispatchKey("s", "KeyS");
    assert.equal(env.api.getState().ttsState, "paused");
    const stoppedAfterPause = audioCtx.stoppedCount;
    assert.ok(stoppedAfterPause >= 1, "Pause should stop scheduled AudioBufferSourceNodes");

    env.document.dispatchKey("s", "KeyS");
    assert.equal(env.api.getState().ttsState, "playing");

    // Test next paragraph (F) & previous paragraph (A)
    env.document.dispatchKey("f", "KeyF");
    assert.equal(env.api.getState().currentBlockIdx, 2);
    env.document.dispatchKey("a", "KeyA");
    assert.equal(env.api.getState().currentBlockIdx, 1);

    // Test rate step hotkeys (+ / -)
    const rateBefore = env.api.getState().rate;
    env.document.dispatchKey("+", "Equal");
    assert.ok(env.api.getState().rate > rateBefore);
    env.document.dispatchKey("-", "Minus");
    assert.equal(env.api.getState().rate, rateBefore);

    // Test stop (D)
    env.document.dispatchKey("d", "KeyD");
    assert.equal(env.api.getState().ttsState, "idle");
  } finally {
    proc.kill("SIGTERM");
    await new Promise((resolve) => proc.once("exit", resolve));
  }
});
