import http.client
import json
import socket
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch

from .cli import build, changes, generate, invoke
from .server import cancel_on_disconnect, handler


class Compatibility(unittest.TestCase):
    def test_inputs_and_outputs_have_opposite_variance(self):
        before = {"field Query.items": "[Int!]!", "input Query.items.ids": "[ID]"}
        after = {"field Query.items": "[Int]!", "input Query.items.ids": "[ID!]"}
        self.assertEqual(len(list(changes(before, after))), 2)
        self.assertFalse(list(changes(after, before)))

    def test_required_input_and_removal(self):
        old = {"type Edit": "input", "input Edit.a": "Int! = default", "value Color.RED": ""}
        new = {"type Edit": "input", "input Edit.a": "Int!", "input Edit.b": "ID!",
               "input Edit.c": "String", "type Other": "input", "input Other.id": "ID!"}
        self.assertEqual(len(list(changes(old, new))), 3)


class Development(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.binary = Path(tmp.name) / "driver"
        build("viewer.dev.main", cls.binary)

    def test_generation_is_reproducible(self):
        path = Path("examples/viewer/lookup.graphql")
        code, manifest = generate(self.binary, [path], "viewer")
        self.assertEqual(manifest, {"Lookup": path.read_text()})
        self.assertEqual(code, path.with_suffix(".blood").read_text())
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            generate(self.binary, [path, path], "viewer")
        for query in ("{ viewer }", "query X { missing }", "query X($id:Int){person(id:$id){id}}"):
            with self.assertRaises(ValueError):
                invoke(self.binary, action="generate", query=query)

    def test_local_client_returns_partial_data(self):
        result = json.loads(invoke(self.binary, action="lookup", query="opaque"))
        self.assertEqual(result["data"], {"person": None})
        self.assertEqual(result["errors"][0]["path"], ["person"])

    def test_idle_disconnect_stops_driver(self):
        server, client = socket.socketpair()
        child = Mock()
        child.poll.return_value = None
        with server:
            client.close()
            cancel_on_disconnect(server, child, threading.Event())
        child.kill.assert_called_once_with()

    def test_contract_and_guest_policy(self):
        snapshot = json.loads(invoke(self.binary, action="contract"))
        self.assertEqual(snapshot["input Query.person.id"], "ID!")
        request = dict(query="{p:person(id:1){name}}", role="guest")
        plan = json.loads(invoke(self.binary, action="explain", **request))
        self.assertEqual(plan["denied"], "Query.person")
        with self.assertRaisesRegex(ValueError, "Forbidden"):
            invoke(self.binary, action="execute", **request)

    def test_session_guard_and_graphql_events(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), handler(self.binary, "secret")) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                with patch("dev.server.time.sleep"):
                    for url, code in [("/api", 403), ("/secret/api", 200)]:
                        client = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
                        self.addCleanup(client.close)
                        body = json.dumps(dict(action="subscribe", query="subscription { n:count }"))
                        client.request("POST", url, body, {"Content-Type": "application/json"})
                        reply = client.getresponse()
                        self.assertEqual(reply.status, code)
                        data = reply.read().decode()
                    self.assertEqual(data.count("event: next"), 10)
                    self.assertIn('"n": 9', data)
                    self.assertTrue(data.endswith("event: complete\ndata: {}\n\n"))
            finally:
                server.shutdown()
                thread.join()
