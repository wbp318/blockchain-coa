"""A JSON-RPC endpoint on localhost answering the registry's read functions (Appendix A.2, A.3)
from a LogReader, so the RPC path can be tested without a chain."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from pyverify.chain import SELECTOR, word_address, word_uint

BY_SELECTOR = {v: k for k, v in SELECTOR.items()}


def _encode(reader, name, args):
    w = [args[i : i + 64] for i in range(0, len(args), 64)]
    iid = int(w[0], 16)
    if name == "getRecord":
        v = reader.get_record(iid, w[1])
        if v is None:
            return [word_uint(0)] * 15
        r, c, a = v["record"], v["change"], v["reattest"]
        return [
            r["batchRef"], r["fileHash"], r["supersedes"], word_uint(r["recordedAt"]), word_address(r["signer"]),
            word_uint(r["kind"]), word_uint(r["status"]), word_uint(r["purpose"]),
            c["ref"], word_uint(c["at"]), word_address(c["by"]), word_uint(c["reasonCode"]),
            word_address(a["signer"]), word_uint(a["at"]), word_uint(v["effective"]),
        ]
    if name == "getSigner":
        s = reader.get_signer(iid, "0x" + w[1][24:])
        return [word_uint(s["validFrom"]), word_uint(s["validUntil"]), word_uint(s["invalidFrom"])]
    if name == "getIssuer":
        i = reader.get_issuer(iid) or {"admin": "0x" + "0" * 40, "pendingAdmin": "0x" + "0" * 40, "registeredAt": 0,
                                      "metadataHash": "0" * 64, "metadataURI": ""}
        uri = i["metadataURI"].encode()
        body = uri.hex().ljust(((len(uri) + 31) // 32) * 64, "0")
        return [word_uint(32), word_address(i["admin"]), word_address(i["pendingAdmin"]), word_uint(i["registeredAt"]),
                i["metadataHash"], word_uint(160), word_uint(len(uri))] + [body[k : k + 64] for k in range(0, len(body), 64)]
    if name == "recordHashByFile":
        return [reader.record_hash_by_file(iid, w[1])]
    if name == "batchRecordCount":
        return [word_uint(len(reader.batch_records(iid, w[1])))]
    if name == "batchRecords":
        items = reader.batch_records(iid, w[1])[int(w[2], 16) :][: int(w[3], 16)]
        return [word_uint(32), word_uint(len(items)), *items]
    raise ValueError(name)


class RpcStub:
    def __init__(self, readers, block=1000, finalized_timestamp=1794240000):
        """`readers` maps a registry address to its LogReader."""
        self.readers = {a.lower(): r for a, r in readers.items()}
        self.block = block
        self.finalized_timestamp = finalized_timestamp
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers["content-length"])))
                try:
                    reply = {"jsonrpc": "2.0", "id": req["id"], "result": stub.answer(req["method"], req["params"])}
                except Exception as e:  # reported as a JSON-RPC error
                    reply = {"jsonrpc": "2.0", "id": req["id"], "error": {"code": -32000, "message": str(e)}}
                body = json.dumps(reply).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def answer(self, method, params):
        if method == "eth_blockNumber":
            return hex(self.block)
        if method == "eth_getBlockByNumber":
            return {"number": hex(self.block - 10), "timestamp": hex(self.finalized_timestamp)}
        if method == "eth_call":
            call, block = params
            if int(block, 16) > self.block:
                raise ValueError("header not found")
            data = call["data"].removeprefix("0x")
            words = _encode(self.readers[call["to"].lower()], BY_SELECTOR[data[:8]], data[8:])
            return "0x" + "".join(words)
        raise ValueError(f"method {method} not supported")

    def close(self):
        self.server.shutdown()
        self.server.server_close()
