'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash, webcrypto } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const vm = require('node:vm');

const prefix = '/svg-test/';
const files = Object.fromEntries(
  ['/index.html', ...Array.from({ length: 15 }, (_, i) => `/page${i}.html`)]
    .map(path => [path, { type: 'text/html', chunks: ['shared'] }])
);
const archive = gzipSync(JSON.stringify({
  files, chunks: { shared: Buffer.from('<html>Xylora</html>').toString('base64') }
}));
const digest = createHash('sha256').update(archive).digest('hex');
const script = readFileSync('templates/boot.js', 'utf8')
  .replaceAll('@@PREFIX@@', prefix).replaceAll('@@DIGEST@@', digest);

function harness({ installed = false, missingEntry = false, activatedDuringRegistration = false } = {}) {
  const entries = new Map();
  if (installed) {
    entries.set(prefix + '__installed__', new Response(digest));
    if (!missingEntry) entries.set(prefix + 'index.html', new Response('cached', {
      headers: { 'X-Xylora-SVG': digest }
    }));
  }
  const messages = [];
  let handler;
  let writes = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let decodes = 0;
  let registrations = 0;
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  const parent = {
    postMessage(message) {
      messages.push(message);
      if (message.type === 'xylora-svg:error') finish({ error: message.message });
    }
  };
  const worker = { state: 'activated', addEventListener() {} };
  const context = {
    ArrayBuffer, Uint8Array, Blob, Response, DecompressionStream,
    crypto: webcrypto, isSecureContext: true,
    console: { error() {} },
    document: { getElementById: () => ({ textContent: '' }) },
    parent,
    location: { replace: url => finish({ url }) },
    navigator: { serviceWorker: {
      async register() {
        registrations++;
        return activatedDuringRegistration ? { installing: worker } : { active: worker };
      }
    } },
    caches: { open: async () => ({
      match: async path => entries.get(path)?.clone(),
      async put(path, response) {
        writes++;
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise(resolve => setTimeout(resolve, 2));
        entries.set(path, response.clone());
        inFlight--;
      }
    }) },
    atob(value) { decodes++; return atob(value); },
    addEventListener(type, listener) { if (type === 'message') handler = listener; },
    setInterval() { return 1; }, clearInterval() {},
    setTimeout, clearTimeout
  };
  vm.runInNewContext(script, context);
  return {
    finished, entries, messages,
    async settle() { await new Promise(resolve => setImmediate(resolve)); },
    deliver(bytes = archive) {
      handler({ source: parent, data: {
        type: 'xylora-svg:bundle',
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      } });
    },
    stats: () => ({ writes, maxInFlight, decodes, registrations })
  };
}

test('completed install opens without requesting, decoding or rewriting the archive', async () => {
  const h = harness({ installed: true });
  assert.deepEqual(await h.finished, { url: prefix + 'index.html?embed=1&svg=1' });
  assert.equal(h.messages.some(m => m.type === 'xylora-svg:request'), false);
  assert.deepEqual(h.stats(), { writes: 0, maxInFlight: 0, decodes: 0, registrations: 1 });
});

test('a completion marker without the entry page triggers installation', async () => {
  const h = harness({ installed: true, missingEntry: true });
  await h.settle();
  assert.equal(h.messages.some(m => m.type === 'xylora-svg:request'), true);
  assert.equal(h.stats().registrations, 0);
});

test('first install writes in parallel, decodes shared chunks once and completes last', async () => {
  const h = harness();
  await h.settle();
  h.deliver();
  assert.deepEqual(await h.finished, { url: prefix + 'index.html?embed=1&svg=1' });
  assert.equal(h.stats().maxInFlight, 8);
  assert.equal(h.stats().decodes, 1);
  assert.equal(h.stats().writes, Object.keys(files).length + 1);
  assert.equal(await h.entries.get(prefix + '__installed__').text(), digest);
  assert.ok(h.messages.some(m => m.message?.includes('16/16')));
});

test('corrupt archives are rejected without marking the install complete', async () => {
  const h = harness();
  await h.settle();
  h.deliver(Buffer.from('not the pinned archive'));
  assert.match((await h.finished).error, /integrity check failed/);
  assert.equal(h.entries.has(prefix + '__installed__'), false);
  assert.equal(h.stats().writes, 0);
});

test('activation completed before the state listener does not stall startup', async () => {
  const h = harness({ installed: true, activatedDuringRegistration: true });
  assert.deepEqual(await h.finished, { url: prefix + 'index.html?embed=1&svg=1' });
});

function launcher() {
  const timers = new Map();
  const frames = [];
  const sent = [];
  let handler;
  const elements = Object.fromEntries(['status', 'message', 'retry', 'spinner', 'bundle']
    .map(id => [id, { hidden: false, textContent: '', addEventListener() {} }]));
  elements.bundle.textContent = archive.toString('base64');
  elements.status.parentNode = { appendChild(frame) { frames.push(frame); } };
  const source = readFileSync('templates/launcher.svg', 'utf8')
    .split('<![CDATA[')[1].split(']]>')[0]
    .replaceAll('@@ENDPOINT@@', 'https://xylora.org')
    .replaceAll('@@PREFIX@@', prefix);
  vm.runInNewContext(source, {
    console: { warn() {}, error() {} },
    document: {
      getElementById: id => elements[id],
      createElementNS(namespace, tag) {
        assert.equal(namespace, 'http://www.w3.org/1999/xhtml');
        assert.equal(tag, 'iframe');
        return {
          contentWindow: { postMessage: message => sent.push(message) },
          setAttribute() {}, addEventListener() {}, remove() {}
        };
      }
    },
    atob, Uint8Array,
    addEventListener(type, listener) { if (type === 'message') handler = listener; },
    setTimeout(callback) { const key = {}; timers.set(key, callback); return key; },
    clearTimeout(key) { timers.delete(key); }
  });
  return {
    frames, elements, sent,
    message(type, origin = 'https://xylora.org') {
      handler({ source: frames.at(-1).contentWindow, origin, data: { type, message: 'Preparing...' } });
    },
    tick() {
      const [key, callback] = timers.entries().next().value;
      timers.delete(key);
      callback();
    }
  };
}

test('XML launcher creates the frame after its listener without relying on document.body', () => {
  const h = launcher();
  assert.equal(h.frames.length, 1);
  assert.equal(h.frames[0].src, 'https://xylora.org' + prefix + 'boot.html');
  h.message('xylora-svg:progress');
  h.message('xylora-svg:request');
  assert.equal(h.sent.length, 1);
  h.message('xylora-svg:request');
  assert.equal(h.sent.length, 1);
  h.message('xylora:export-ready', 'https://untrusted.example');
  assert.equal(h.elements.status.hidden, false);
  h.message('xylora:export-ready');
  assert.equal(h.elements.status.hidden, true);
});

test('unresponsive bootstrap is retried only three times, then offers manual retry', () => {
  const h = launcher();
  h.tick();
  h.tick();
  h.tick();
  assert.equal(h.frames.length, 3);
  assert.equal(h.elements.retry.hidden, false);
  assert.match(h.elements.message.textContent, /Loading stalled/);
});
