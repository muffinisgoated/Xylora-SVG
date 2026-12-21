# Xylora SVG

`index.svg` embeds Xylora's main HTML pages, CSS, JavaScript, client proxy engines,
WebAssembly and fonts in a compressed archive. Open it as a document using a
JavaScript-capable SVG host, such as jsDelivr, or download and open the file.
GitHub's image preview does not run SVG applications.

The existing Xylora endpoint supplies APIs, WebSocket relays, games/media and
other non-bundled assets. This is not an offline server. Private server code,
credentials, account/player data, backups and repository metadata are excluded.
Third-party code retains its embedded notices.

The small files under `endpoint/` are the matching, integrity-pinned installer
and narrowly scoped service worker deployed on the live endpoint. The installer
accepts only the exact bundled archive, not arbitrary scripts from other sites.
The normal Xylora site and its root service worker are not replaced.

Completed installations are reused on subsequent visits without decoding or
rewriting the archive. First installation writes up to eight files concurrently
and displays progress. An unresponsive installer frame is retried up to three
times; a visible retry button is provided if startup still fails.
The first download still includes the entire embedded archive, so its transfer
time depends on the connection speed.

Rebuild with Python 3:

```sh
python3 build.py --source /path/to/xylora --endpoint https://xylora.org
```

Deploy the generated `endpoint/` directory beneath the endpoint's public web
root. Publish the matching SVG and inspect `bundle-manifest.json` for its exact
file list, size, scope and digest. A new source build gets an isolated scope.
Online connectivity and browser service-worker/storage support are required.
