# -*- coding: utf-8 -*-
"""حماية SSRF في طبقة بايثون: python -m unittest discover -s tests -v"""
import os, sys, threading, unittest, http.server, urllib.error
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import net  # noqa: E402


class _H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"x" * (9 * 1024 * 1024) if self.path == "/big" else b"hello")

    def log_message(self, *a):
        pass


class SSRF(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _H)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        os.environ.pop("VHUB_ALLOW_PRIVATE", None)

    def test_private_ips(self):
        for ip in ["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1", "::ffff:7f00:1", "::ffff:c0a8:101", "::ffff:a9fe:a9fe", "::127.0.0.1", "fec0::1", "fd00::1", "0.0.0.0", "garbage"]:
            self.assertTrue(net.is_private_ip(ip), ip)
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]:
            self.assertFalse(net.is_private_ip(ip), ip)

    def test_blocks_local_and_other_schemes(self):
        for u in ["http://127.0.0.1:%d/" % self.port, "http://localhost:%d/" % self.port, "http://[::ffff:7f00:1]:%d/" % self.port, "file:///etc/passwd"]:
            with self.assertRaises(urllib.error.URLError, msg=u):
                net.get(u, retries=0)

    def test_escape_hatch_and_size_limit(self):
        os.environ["VHUB_ALLOW_PRIVATE"] = "1"
        try:
            self.assertEqual(net.get("http://127.0.0.1:%d/" % self.port, retries=0)[0], "hello")
            with self.assertRaises(ValueError):
                net.get("http://127.0.0.1:%d/big" % self.port, retries=0)
        finally:
            os.environ.pop("VHUB_ALLOW_PRIVATE", None)


if __name__ == "__main__":
    unittest.main()
