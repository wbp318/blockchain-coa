"""python -m pyverify: every mode, its exit code, and reads over JSON-RPC (Appendix A)."""

import contextlib
import copy
import io
import json
import pathlib
import tempfile
import unittest

from pyverify.__main__ import EXIT, main
from pyverify.registry import LogReader
from tests.logs import SEALER, VECTORS, load, seal_chain_logs
from tests.rpc_stub import RpcStub

VERDICTS = VECTORS / "verdicts"
REGISTRY = "0x1111111111111111111111111111111111111111"
TRUST = ["--chain", "8453", "--registry", REGISTRY, "--issuer", "1"]


def run(*argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = main([str(a) for a in argv])
    return code, out.getvalue(), err.getvalue()


class Vectors(unittest.TestCase):
    def test_every_scenario_exits_with_its_verdict(self):
        for path in sorted(VERDICTS.glob("*.json")):
            expected = json.loads(path.read_text(encoding="utf-8"))["expected"]["verdict"]
            with self.subTest(path.name):
                code, out, _ = run("vector", path)
                self.assertEqual(code, EXIT[expected])
                self.assertTrue(out.startswith(expected + ":"))

    def test_json_output(self):
        code, out, _ = run("vector", VERDICTS / "REVOKED.json", "--json")
        self.assertEqual(code, 11)
        self.assertEqual(json.loads(out)["status"]["reason"], "issued-in-error")


class OverRpc(unittest.TestCase):
    """The VALID scenario's registry served over JSON-RPC by two endpoints."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = pathlib.Path(cls.tmp.name)
        cls.valid = load("verdicts/VALID.json")
        cls.logs = cls.valid["chain"]["registries"]["8453:" + REGISTRY]
        cls.stubs = [RpcStub({REGISTRY: LogReader(cls.logs)}) for _ in range(2)]
        cls.liar = RpcStub({REGISTRY: LogReader(cls.logs[:3])})
        seal = load("seal.json")
        cls.seal_stubs = [RpcStub({SEALER["registry"]: LogReader(seal_chain_logs([seal["sealHash"]]))}) for _ in range(2)]
        bundle = cls.valid["input"]["bundle"]
        cls.bundle = cls.write("bundle.json", json.dumps(bundle))
        cls.pdf = cls.write("coa.pdf", bytes.fromhex(load("verdicts/VALID-file-only.json")["input"]["fileHex"]))
        cls.copy = cls.write("copy.pdf", bytes.fromhex(load("verdicts/NOT_FOUND.json")["input"]["fileHex"]))
        cls.leaves = cls.write("leaves.json", json.dumps({
            "seal": seal["seal"],
            "logs": [{k: v for k, v in log.items() if k != "leafHash"} for log in seal["logs"]],
        }))
        altered = copy.deepcopy(bundle)
        altered["record"]["report"]["result"] = "fail"
        cls.altered = cls.write("altered.json", json.dumps(altered))
        cls.broken = cls.write("broken.json", b'{"type": "coa-bundle", "v": 1.0}')

    @classmethod
    def tearDownClass(cls):
        for s in [*cls.stubs, cls.liar, *cls.seal_stubs]:
            s.close()
        cls.tmp.cleanup()

    @classmethod
    def write(cls, name, content):
        path = cls.dir / name
        path.write_bytes(content.encode() if isinstance(content, str) else content)
        return path

    def rpc(self, *stubs):
        return [x for s in (stubs or self.stubs) for x in ("--rpc", s.url)]

    def test_bundle(self):
        code, out, _ = run("bundle", self.bundle, "--file", self.pdf, *self.rpc(), *TRUST, "--no-fetch", "--now", self.valid["now"])
        self.assertEqual(code, 0, out)
        self.assertIn("pass  batch.history", out)
        self.assertIn("warn  issuer.binding", out)

    def test_bundle_result_matches_the_vector(self):
        _, out, _ = run("bundle", self.bundle, *self.rpc(), *TRUST, "--no-fetch", "--now", self.valid["now"], "--json")
        result = json.loads(out)
        expected = dict(self.valid["expected"]["checks"])
        del expected["record.id"]  # bundle mode: no link
        expected["issuer.binding"] = "warn"  # fetching turned off
        self.assertEqual({c["id"]: c["outcome"] for c in result["checks"]}, expected)
        self.assertEqual(result["history"], self.valid["expected"]["history"])
        self.assertEqual(result["status"], self.valid["expected"]["status"])

    def test_bundle_without_an_issuer_trusts_the_records(self):
        code, out, err = run("bundle", self.bundle, *self.rpc(), "--no-fetch", "--now", self.valid["now"])
        self.assertEqual(code, 0, out + err)
        self.assertIn("trusting the issuer the record names", err)

    def test_altered_and_unreadable_bundles_are_invalid(self):
        self.assertEqual(run("bundle", self.altered, *self.rpc(), *TRUST, "--no-fetch")[0], 20)
        self.assertEqual(run("bundle", self.broken, *self.rpc(), *TRUST, "--no-fetch")[0], 20)

    def test_endpoints_that_disagree_are_an_error(self):
        code, out, _ = run("bundle", self.bundle, *self.rpc(self.stubs[0], self.liar), *TRUST, "--no-fetch")
        self.assertEqual(code, 30)
        self.assertIn("disagree", out)

    def test_file(self):
        self.assertEqual(run("file", self.pdf, *self.rpc(), *TRUST)[0], 0)
        self.assertEqual(run("file", self.copy, *self.rpc(), *TRUST)[0], 21)

    def test_replay(self):
        args = ["replay", self.bundle, "--leaves", self.leaves, *TRUST, "--no-fetch", "--now", self.valid["now"],
                "--seal-rpc", self.seal_stubs[0].url, "--seal-rpc", self.seal_stubs[1].url]
        code, out, err = run(*args, "--sealer", f"1:{SEALER['registry']}:7")
        self.assertEqual(code, 0, out + err)
        meta = self.write("meta.json", json.dumps(self.valid["input"]["bundle"]["issuerMetadata"]))
        self.assertEqual(run(*args, "--metadata", meta)[0], 0)
        self.assertEqual(run(*args)[0], 30)  # no accepted sealer
        self.assertEqual(run(*args, "--sealer", f"1:{SEALER['registry']}:8")[0], 30)


if __name__ == "__main__":
    unittest.main()
