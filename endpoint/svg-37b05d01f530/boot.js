'use strict';
(() => {
  const prefix = '/svg-37b05d01f530/';
  const digest = '3e3fd341f01fc463f0d2d4538da54ccf62963e19d55d17b4516e906041c9912d';
  const cacheName = 'xylora-svg-' + digest;
  const completedPath = prefix + '__installed__';
  let installing = false;
  let requestTimer;
  function progress(message) {
    document.getElementById('status').textContent = message;
    parent.postMessage({ type: 'xylora-svg:progress', message }, '*');
  }
  function fail(error) {
    console.error('Xylora SVG installation failed:', error);
    const message = 'Could not install Xylora: ' + error.message;
    document.getElementById('status').textContent = message;
    parent.postMessage({ type: 'xylora-svg:error', message }, '*');
  }
  async function install(bytes) {
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 20_000_000) throw new Error('Invalid bundle size.');
    const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      value => value.toString(16).padStart(2, '0')).join('');
    // Only the reviewed build may execute on the endpoint's origin.
    if (actual !== digest) throw new Error('Bundle integrity check failed.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const bundle = JSON.parse(await new Response(stream).text());
    if (!bundle.files?.['/index.html']) throw new Error('Bundle is missing the entry page.');
    const cache = await caches.open(cacheName);
    const files = Object.entries(bundle.files);
    for (const [path] of files) {
      if (!path.startsWith('/') || path.includes('..') || path.includes('?') || path.includes('#')) {
        throw new Error('Invalid bundled file path.');
      }
    }
    const decoded = new Map();
    let next = 0;
    let completed = 0;
    async function writeFiles() {
      while (next < files.length) {
        const [path, file] = files[next++];
        const parts = file.chunks.map(key => {
          if (!decoded.has(key)) {
            const binary = atob(bundle.chunks[key]);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            decoded.set(key, bytes);
          }
          return decoded.get(key);
        });
        await cache.put(prefix + path.slice(1), new Response(new Blob(parts), {
          headers: { 'Content-Type': file.type, 'X-Xylora-SVG': digest }
        }));
        completed++;
        if (completed % 8 === 0 || completed === files.length) {
          progress('Installing Xylora: ' + completed + '/' + files.length + ' files');
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, files.length) }, writeFiles));
    await cache.put(completedPath, new Response(digest));
    await launch();
  }
  async function launch() {
    progress('Opening Xylora...');
    const registration = await navigator.serviceWorker.register(prefix + 'sw.js', { scope: prefix });
    if (registration.active?.state !== 'activated') {
      await new Promise((resolve, reject) => {
        const worker = registration.installing || registration.waiting || registration.active;
        if (!worker) return reject(new Error('Service worker did not install.'));
        const timer = setTimeout(() => reject(new Error('Service worker activation timed out.')), 20000);
        function check() {
          if (worker.state === 'activated') { clearTimeout(timer); resolve(); }
          else if (worker.state === 'redundant') { clearTimeout(timer); reject(new Error('Service worker became redundant.')); }
        }
        worker.addEventListener('statechange', check);
        check();
      });
    }
    location.replace(prefix + 'index.html?embed=1&svg=1');
  }
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'xylora-svg:bundle' || installing) return;
    installing = true;
    clearInterval(requestTimer);
    install(event.data.bytes).catch(fail);
  });
  async function start() {
    if (!isSecureContext || !navigator.serviceWorker || !globalThis.DecompressionStream) {
      throw new Error('This browser needs HTTPS, service workers and gzip decompression support.');
    }
    const cache = await caches.open(cacheName);
    const [completed, entry] = await Promise.all([
      cache.match(completedPath), cache.match(prefix + 'index.html')
    ]);
    if (completed && await completed.text() === digest && entry?.headers.get('X-Xylora-SVG') === digest) {
      await launch();
      return;
    }
    progress('Preparing the embedded Xylora files...');
    let attempts = 0;
    function request() {
      parent.postMessage({ type: 'xylora-svg:request' }, '*');
      if (++attempts >= 120) {
        clearInterval(requestTimer);
        fail(new Error('The SVG did not provide its embedded bundle.'));
      }
    }
    requestTimer = setInterval(request, 500);
    request();
  }
  start().catch(fail);
})();
