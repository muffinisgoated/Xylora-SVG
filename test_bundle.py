import base64
import gzip
import hashlib
import json
from pathlib import Path
import unittest
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent


class BundleTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.svg = ROOT / "index.svg"
        cls.manifest = json.loads((ROOT / "bundle-manifest.json").read_text())
        document = ET.parse(cls.svg)
        payload = document.find(".//{http://www.w3.org/1999/xhtml}script[@id='bundle']")
        cls.archive = base64.b64decode(payload.text, validate=True)
        cls.bundle = json.loads(gzip.decompress(cls.archive))

    def test_artifact_integrity_and_size(self):
        self.assertEqual(hashlib.sha256(self.archive).hexdigest(), self.manifest["sha256"])
        self.assertEqual(self.svg.stat().st_size, self.manifest["svgBytes"])
        self.assertLess(self.svg.stat().st_size, 20_000_000)

    def test_all_files_reconstruct_and_private_data_is_excluded(self):
        files = self.bundle["files"]
        self.assertEqual(sorted(files), self.manifest["paths"])
        for path, file in files.items():
            with self.subTest(path=path):
                self.assertFalse(any(part.startswith(".") or part in {"data", "backups", "node_modules"}
                                     for part in path.split("/") if part))
                content = b"".join(base64.b64decode(self.bundle["chunks"][key], validate=True)
                                   for key in file["chunks"])
                self.assertTrue(content)
        for key, encoded in self.bundle["chunks"].items():
            self.assertEqual(hashlib.sha256(base64.b64decode(encoded)).hexdigest(), key)

    def test_main_pages_are_embedded_and_navigation_is_scoped(self):
        for path in ("/index.html", "/home.html", "/browse.html", "/ai.html", "/spotify.html", "/study.html"):
            file = self.bundle["files"][path]
            html = b"".join(base64.b64decode(self.bundle["chunks"][key]) for key in file["chunks"]).decode()
            self.assertIn("<html", html.lower())
            self.assertNotIn('id="page-payload"', html)
        file = self.bundle["files"]["/index.html"]
        html = b"".join(base64.b64decode(self.bundle["chunks"][key]) for key in file["chunks"]).decode()
        self.assertIn(self.manifest["scope"] + "home.html", html)
        self.assertNotIn('data-page="/home.html"', html)


if __name__ == "__main__":
    unittest.main()
