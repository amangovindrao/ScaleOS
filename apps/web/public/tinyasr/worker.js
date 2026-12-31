/* tinyasr WebAssembly recognition worker (single-threaded WASM + Silero VAD). */
let MEM = null;
let x = null;
const models = {}; // file -> tinyasr_models pointer
const BEAM = 1; // greedy second-pass beam for fast in-browser transcription
let S = 0;
let M = 0;
let vad = null;

const mem = () => new Uint8Array(MEM.buffer);

function str(p) {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}

function put(b) {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}

function cstr(s) {
  return put(new TextEncoder().encode(s + '\0'));
}

function free([p, n]) {
  x.tinyasr_dealloc(p, n);
}

function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    x.tinyasr_dealloc(p, a.length * 4);
  }
}

function loadModel(file, buf) {
  if (models[file]) return;
  const a = put(new Uint8Array(buf));
  const v = put(vad);
  const err = x.tinyasr_alloc(256);
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const e = str(err);
  x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || 'Could not load speech model ' + file);
  models[file] = m;
}

function createSession(lang) {
  const l = cstr(lang || 'en');
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = x.tinyasr_session_new(M, l[0], x.tinyasr_clock(), BEAM, 0, err, 512);
  const e = str(err);
  free(l);
  x.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || 'Could not start speech recognition');
  return p;
}

function stopSession(emitEvents) {
  if (!S) return;
  if (emitEvents) {
    postMessage({ type: 'events', ev: JSON.parse(str(x.tinyasr_session_finish(S))) });
  }
  x.tinyasr_session_free(S);
  S = 0;
}

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      vad = new Uint8Array(m.vad);
      const mod = await WebAssembly.compile(m.wasm);
      const inst = await WebAssembly.instantiate(mod, {
        env: { now: () => performance.now() / 1000 },
      });
      x = inst.exports;
      MEM = x.memory;
      postMessage({ type: 'ready' });
    } else if (m.type === 'model') {
      loadModel(m.file, m.buf);
      postMessage({ type: 'loaded', file: m.file });
    } else if (m.type === 'start') {
      stopSession(false);
      M = models[m.file];
      if (!M) throw new Error('Speech model not loaded: ' + m.file);
      S = createSession(m.lang);
      postMessage({ type: 'started' });
    } else if (m.type === 'audio') {
      if (S) {
        const res = withPcm(m.x, (p) => x.tinyasr_session_push(S, p, m.x.length));
        postMessage({ type: 'events', ev: JSON.parse(str(res)) });
      }
    } else if (m.type === 'stop') {
      stopSession(true);
      postMessage({ type: 'stopped' });
    } else if (m.type === 'abort') {
      stopSession(false);
      postMessage({ type: 'stopped' });
    }
  } catch (err) {
    postMessage({ type: 'error', text: String((err && err.stack) || err) });
  }
};
