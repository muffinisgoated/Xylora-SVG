#!/usr/bin/env python3
import argparse
import base64
import gzip
import hashlib
import json
import mimetypes
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent
DIRECTORIES = (
    "css", "js", "fonts", "storage/browser", "storage/js", "pxa2", "px3", "s3",
    "sj3", "sjv2", "uv", "kl", "gx", "iz3", "izl2", "ev2", "nest", "astra-local", "cdn",
)
EXTENSIONS = {".html", ".js", ".mjs", ".css", ".wasm", ".json", ".woff", ".woff2", ".ttf", ".otf"}
TEXT = {".html", ".js", ".mjs", ".css"}
MIMES = {".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm"}

def chunks(data):
    start = 0
    rolling = 0
    for index, value in enumerate(data):
        rolling = ((rolling << 1) + ((value + 1) * 2654435761)) & 0xffffffff
        length = index - start + 1
        if length >= 2048 and ((rolling & 8191) == 0 or length >= 16384):
            yield data[start:index + 1]
            start = index + 1
            rolling = 0
    if start < len(data):
        yield data[start:]


def decode_page(data):
    text = data.decode("utf-8")
    match = re.search(r'<script id="page-payload" type="application/json">(.*?)</script>', text, re.S)
    if not match:
        return text
    # Apply the site's existing page-loader encoding, before adjusting local page links.
    encoded = json.loads(match[1])
    return encoded.translate(str.maketrans(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
        "KLMNOPQRSTUVWXYZABCDEFGHIJklmnopqrstuvwxyzabcdefghij",
    ))


def build(source, endpoint):
    if not endpoint.startswith("https://") or endpoint.endswith("/"):
        raise ValueError("Endpoint must be an HTTPS origin without a trailing slash")
    public = source / "public"
    selected = set()
    for path in public.iterdir():
        if path.is_file() and path.suffix in EXTENSIONS:
            selected.add(path)
    for directory in DIRECTORIES:
        folder = public / directory
        if folder.is_dir():
            selected.update(p for p in folder.rglob("*") if p.is_file() and (
                p.suffix in EXTENSIONS or p.name.lower() in {"license", "license.txt", "notice", "notice.txt"}
            ))
    selected = sorted(p for p in selected if not p.is_symlink() and not any(
        part.startswith(".") or ".bak" in part or ".before" in part
        for part in p.relative_to(public).parts
    ))
    originals = {"/" + p.relative_to(public).as_posix(): p.read_bytes() for p in selected}
    for name, data in originals.items():
        if re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|(?<![A-Za-z0-9+/])AKIA[A-Z0-9]{16}(?![A-Za-z0-9+/])", data):
            raise ValueError("Potential credential in selected public file: " + name)
    identity = hashlib.sha256()
    for name, data in originals.items():
        identity.update(name.encode() + b"\0" + data)
    for name in ("launcher.svg", "boot.html", "boot.js", "sw.js"):
        identity.update((ROOT / "templates" / name).read_bytes())
    prefix = "/svg-" + identity.hexdigest()[:12] + "/"
    pages = [Path(name).name for name in originals if name.count("/") == 1 and name.endswith(".html")]
    navigation = re.compile(r"(?<![\w/-])/(" + "|".join(re.escape(p) for p in pages) + r")(?=[?\"'#<>\s\\]|$)")
    files = {}
    shared = {}
    for name, data in originals.items():
        suffix = Path(name).suffix
        if suffix in TEXT:
            text = decode_page(data) if suffix == ".html" else data.decode("utf-8")
            data = navigation.sub(lambda match: prefix + match[1], text).encode("utf-8")
        parts = []
        for chunk in chunks(data):
            key = hashlib.sha256(chunk).hexdigest()
            shared.setdefault(key, base64.b64encode(chunk).decode("ascii"))
            parts.append(key)
        files[name] = {
            "type": MIMES.get(suffix) or mimetypes.guess_type(name)[0] or "application/octet-stream",
            "chunks": parts,
        }
    archive = gzip.compress(json.dumps({"files": files, "chunks": shared}, separators=(",", ":"), ensure_ascii=True).encode(), mtime=0)
    digest = hashlib.sha256(archive).hexdigest()
    replacements = {
        "@@ENDPOINT@@": endpoint,
        "@@PREFIX@@": prefix,
        "@@DIGEST@@": digest,
        "@@ARCHIVE@@": base64.b64encode(archive).decode("ascii"),
        "@@COUNT@@": str(len(files)),
    }

    def render(name):
        text = (ROOT / "templates" / name).read_text()
        for token, value in replacements.items():
            text = text.replace(token, value)
        if re.search(r"@@[A-Z]+@@", text):
            raise ValueError("Unresolved template token: " + name)
        return text

    svg = render("launcher.svg")
    if len(svg.encode()) > 20_000_000:
        raise ValueError(f"SVG exceeds jsDelivr's 20 MB file limit: {len(svg.encode())} bytes")
    (ROOT / "index.svg").write_text(svg)
    deploy = ROOT / "endpoint" / prefix.strip("/")
    deploy.mkdir(parents=True, exist_ok=True)
    for name in ("boot.html", "boot.js", "sw.js"):
        (deploy / name).write_text(render(name))
    manifest = {
        "endpoint": endpoint, "scope": prefix, "sha256": digest,
        "files": len(files), "archiveBytes": len(archive), "svgBytes": len(svg.encode()),
        "paths": sorted(files),
        "external": "Server APIs, WebSocket relays, game/media assets and third-party CDNs remain online.",
    }
    (ROOT / "bundle-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({key: value for key, value in manifest.items() if key != "paths"}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build the public Xylora web-code SVG; never reads server credentials or user data.")
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--endpoint", default="https://xylora.org")
    args = parser.parse_args()
    build(args.source, args.endpoint)
