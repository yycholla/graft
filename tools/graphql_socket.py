"""A WebSocket client by hand, for the graphql-transport-ws protocol."""
import json
import os
import socket


class GraphqlSocket:
    def __init__(self, port, token):
        self.socket = socket.create_connection(("127.0.0.1", port), timeout=20)
        self.socket.sendall((f"GET /graphql/socket HTTP/1.1\r\nHost: local\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n"
                             "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                             "Sec-WebSocket-Protocol: graphql-transport-ws\r\n\r\n").encode())
        self.file = self.socket.makefile("rb")
        head = b"".join(iter(self.file.readline, b"\r\n"))
        assert head.startswith(b"HTTP/1.1 101") and b"Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=" in head, head
        self.send(type="connection_init", payload={"Authorization": "Bearer " + token})

    def send(self, **message):
        text = json.dumps(message).encode()
        size = bytes([0x80 | len(text)]) if len(text) < 126 else bytes([0x80 | 126]) + len(text).to_bytes(2, "big")
        key = os.urandom(4)
        self.socket.sendall(b"\x81" + size + key + bytes(c ^ key[i % 4] for i, c in enumerate(text)))

    def subscribe(self, name, body):
        """`body` is the JSON text of a GraphQL request."""
        self.send(id=name, type="subscribe", payload=json.loads(body))

    def message(self):
        """The next message, or the code with which the server closed. Skips pings."""
        while True:
            kind, size = self.file.read(2)
            if size == 126:
                size = int.from_bytes(self.file.read(2), "big")
            text = self.file.read(size)
            if kind == 0x88:
                return int.from_bytes(text[:2], "big")
            if kind == 0x81:
                return json.loads(text)

    def close(self):
        self.file.close()
        self.socket.close()
