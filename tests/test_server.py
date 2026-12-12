"""
실월세 Lab 서버 API, SSRF 방어, HTML 메타데이터 파싱 단위 테스트
실행: python tests/test_server.py
"""
import json
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


class TestRealRentServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.RealRentHandler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        time.sleep(0.15)

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def _url(self, path):
        return f"http://127.0.0.1:{self.port}{path}"

    def test_health_endpoint(self):
        with urllib.request.urlopen(self._url("/api/health"), timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            data = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(data["ok"])
            self.assertIn("hasServerGeminiKey", data)

    def test_static_index_and_js_mime(self):
        with urllib.request.urlopen(self._url("/index.html"), timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            body = resp.read().decode("utf-8")
            self.assertIn("실월세 Lab", body)

        with urllib.request.urlopen(self._url("/js/engine/physics.js"), timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertIn("javascript", resp.headers.get("Content-Type", ""))

    def test_ssrf_blocks_localhost_and_private_ip(self):
        for bad_url in ["http://127.0.0.1:8080/secret", "http://localhost/admin", "file:///etc/passwd"]:
            req = urllib.request.Request(
                self._url("/api/parse-listing"),
                data=json.dumps({"url": bad_url}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(req, timeout=5)
            self.assertEqual(ctx.exception.code, 400)

    def test_extract_meta_from_html(self):
        sample_html = """
        <html><head>
        <meta property="og:title" content="마포구 망원동 원룸 1000/55" />
        <meta name="description" content="관리비 7만 전용 24㎡ 2015년 준공 남향" />
        </head></html>
        """
        meta = server.extract_meta_from_html(sample_html)
        self.assertIn("1000/55", meta["title"])
        self.assertIn("2015년", meta["description"])

    def test_building_ledger_missing_key_graceful(self):
        req = urllib.request.Request(
            self._url("/api/building-ledger"),
            data=json.dumps({"sigunguCd": "11620", "bjdongCd": "10200", "bun": "1", "ji": "0"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            data = json.loads(resp.read().decode("utf-8"))
            self.assertFalse(data["ok"])
            self.assertIn("DATA_GO_KR_SERVICE_KEY", data["message"])

    def test_pick_best_gemini_models_ranking(self):
        sample_models = [
            {"name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"]},
            {"name": "models/gemini-2.5-flash-tts", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-2.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-3-flash-preview", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-3.8-flash", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-flash-latest", "supportedGenerationMethods": ["generateContent"]},
        ]
        ranked = server.pick_best_gemini_models(sample_models)
        self.assertEqual(ranked[0], "gemini-flash-latest")
        self.assertEqual(ranked[1], "gemini-3.8-flash")
        self.assertEqual(ranked[2], "gemini-3-flash-preview")
        self.assertNotIn("gemini-2.5-flash-tts", ranked)
        self.assertNotIn("text-embedding-004", ranked)


if __name__ == "__main__":
    unittest.main(verbosity=2)
