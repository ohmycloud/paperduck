"""Host-side protocol tests; no Kindle required. Does NOT validate real FBInk or suspend."""
import http.server
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "devices/kindle/paperduck.sh"


class KindleProtocolTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.requests = []
        self.http_status = 200
        self.body = b"\x89PNG\r\n\x1a\n" + b"protocol-test-not-a-real-image"
        owner = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                owner.requests.append(dict(self.headers))
                self.send_response(owner.http_status)
                self.send_header("ETag", '"frame-a"')
                self.send_header("X-Next-Refresh-Seconds", "900")
                self.end_headers()
                if owner.http_status == 200:
                    self.wfile.write(owner.body)

            def log_message(self, *_args):
                pass

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.fbink = self.root / "fbink"
        self.fbink.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> "$FBINK_LOG"\nexit "${FBINK_EXIT:-0}"\n')
        self.fbink.chmod(0o700)
        self.config = self.root / "paperduck.conf"
        self.config.write_text(
            f"SERVER_URL='http://127.0.0.1:{self.server.server_port}'\n"
            "ALLOW_HTTP=1\nDEVICE_ID='test'\nDEVICE_TOKEN='device-secret'\n"
            f"STATE_DIR='{self.root / 'state'}'\nFBINK='{self.fbink}'\n"
        )

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def run_client(self, fbink_exit="0"):
        return subprocess.run(
            ["sh", str(SCRIPT), "--config", str(self.config), "--once"],
            env={**os.environ, "FBINK_LOG": str(self.root / "fbink.log"), "FBINK_EXIT": fbink_exit},
            capture_output=True, text=True, timeout=10,
        )

    def test_download_then_304_does_not_redraw(self):
        first = self.run_client()
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertEqual(self.requests[0]["Authorization"], "Bearer device-secret")
        self.assertNotIn("If-None-Match", self.requests[0])
        self.assertEqual((self.root / "state/etag").read_text().strip(), '"frame-a"')
        self.assertIn("-c -f -g", (self.root / "fbink.log").read_text())
        self.http_status = 304
        second = self.run_client()
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(self.requests[1]["If-None-Match"], '"frame-a"')
        self.assertEqual(len((self.root / "fbink.log").read_text().splitlines()), 1)

    def test_display_failure_does_not_acknowledge_new_etag(self):
        failed = self.run_client("1")
        self.assertNotEqual(failed.returncode, 0)
        self.assertFalse((self.root / "state/etag").exists())
        self.assertEqual(self.run_client().returncode, 0)
        self.assertNotIn("If-None-Match", self.requests[1])

    def test_http_error_keeps_last_good_frame(self):
        self.assertEqual(self.run_client().returncode, 0)
        previous = (self.root / "state/frame.png").read_bytes()
        self.http_status = 500
        self.assertNotEqual(self.run_client().returncode, 0)
        self.assertEqual((self.root / "state/frame.png").read_bytes(), previous)
        self.assertEqual((self.root / "state/etag").read_text().strip(), '"frame-a"')

    def test_invalid_image_never_reaches_fbink(self):
        self.body = b"<html>upstream error</html>"
        self.assertNotEqual(self.run_client().returncode, 0)
        self.assertFalse((self.root / "fbink.log").exists())


if __name__ == "__main__":
    unittest.main()
