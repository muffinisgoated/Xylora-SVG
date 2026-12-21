'use strict';
(() => {
  const prefix = '/svg-c4ef5adf2afc/';
  const digest = '7069bc593104ba827eb09f26b98b23e5e16a76b931910a360880a9ef59c5f7b4';
  const cacheName = 'xylora-svg-' + digest;
  let installing = false;
  let requestTimer;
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
    for (const [path, file] of Object.entries(bundle.files)) {
      if (!path.startsWith('/') || path.includes('..') || path.includes('?') || path.includes('#')) {
        throw new Error('Invalid bundled file path.');
      }
      const parts = file.chunks.map(key => Uint8Array.from(atob(bundle.chunks[key]), char => char.charCodeAt(0)));
      const body = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
      let offset = 0;
      for (const part of parts) {
        body.set(part, offset);
        offset += part.length;
      }
      await cache.put(prefix + path.slice(1), new Response(body, {
        headers: { 'Content-Type': file.type, 'X-Xylora-SVG': digest }
      }));
    }
    await navigator.serviceWorker.register(prefix + 'sw.js', { scope: prefix });
    const registration = await navigator.serviceWorker.getRegistration(prefix);
    if (!registration?.active) {
      await new Promise((resolve, reject) => {
        const worker = registration?.installing || registration?.waiting;
        if (!worker) return reject(new Error('Service worker did not install.'));
        const timer = setTimeout(() => reject(new Error('Service worker activation timed out.')), 20000);
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') { clearTimeout(timer); resolve(); }
          else if (worker.state === 'redundant') { clearTimeout(timer); reject(new Error('Service worker became redundant.')); }
        });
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
  if (!isSecureContext || !navigator.serviceWorker || !globalThis.DecompressionStream) {
    fail(new Error('This browser needs HTTPS, service workers and gzip decompression support.'));
  } else {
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
})();
