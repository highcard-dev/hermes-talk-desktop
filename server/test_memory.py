import os
import tempfile
import time
import unittest
from unittest.mock import patch
from pathlib import Path
import desktop_memory as m


class Tests(unittest.TestCase):
    def test_round_robin_and_limits(self):
        facts = {"a": ["one", "two"], "b": ["three", "two"]}
        self.assertEqual(m.summarize(facts, 100), "one\nthree\ntwo")
        self.assertEqual(len(m.summarize(facts, 2)), 6)

    def test_stale_and_partial(self):
        c = m.Cache()
        with patch.object(c, "lookup", return_value=({"a": ["sample"]}, 2)):
            c.refresh()
        self.assertTrue(c.partial)
        with patch.object(c, "lookup", side_effect=TimeoutError()):
            c.refresh()
        self.assertEqual(c.snapshot, {"a": ["sample"]})
        with patch.object(m, "settings"),patch.object(c, "thread", object()):
            self.assertNotIn("sample", str(c.request({"enabled": True})))
            ctx = {"enabled": True,"action": "context"}
            self.assertEqual(c.request(ctx)["text"], "sample")
            c.last -= 4000
            self.assertEqual(c.request(ctx)["text"], "")
            self.assertEqual(c.request({"enabled": False}), {"state":"off"})

    def test_cache_nonblocking(self):
        c = m.Cache()
        with patch.object(m, "settings"),patch.object(c, "lookup", return_value=({"a":["result"]}, 1)):
            self.assertEqual(c.request({"enabled":True})["state"], "warming")
            for _ in range(100):
                if c.last:
                    break
                time.sleep(.01)
            self.assertEqual(c.request({"enabled":True})["state"], "ready")
            worker=c.thread
            c.request({"enabled":False})
            worker.join(1)
            self.assertEqual(c.snapshot, {})

    def test_background_read_and_direct_search(self):
        with patch.object(m.urllib.request, "build_opener") as make:
            client = make.return_value
            response = client.open.return_value.__enter__.return_value
            response.read.return_value = b'{"items":[{"text":"new fact"},{"text":"password private"}]}'
            self.assertEqual(m.fetch("http://localhost", "test", "example", None, 20), ["new fact"])
            req = client.open.call_args.args[0]
            self.assertEqual(req.get_method(), "GET")
            self.assertTrue(req.full_url.endswith("/memories/list?limit=8"))
            response.read.return_value = b'{"results":[{"text":"specific fact"}]}'
            self.assertEqual(m.fetch("http://localhost", "test", "example", "topic", 32), ["specific fact"])
            req = client.open.call_args.args[0]
            self.assertEqual(req.get_method(), "POST")
            self.assertTrue(req.full_url.endswith("/memories/recall"))

    def test_endpoint(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,HERMES_HOME=d):
            path = Path(d)/"hindsight"
            path.mkdir()
            (path/"config.json").write_text('{"api_url":"http://example.org","bank_id":"abc"}')
            self.assertRaises(ValueError,m.settings)
