"""pyverify against the protocol's test vectors (packages/core/test-vectors)."""

import json
import pathlib
import unittest

from pyverify import merkle, scenario, seal
from pyverify.canonical import ProtocolError, canonical_bytes, canonicalize, parse_json_bytes, record_hash, sha256_hex
from pyverify.chain import effective_status
from pyverify.ids import bytes_to_id26, normalize_id26

VECTORS = pathlib.Path(__file__).resolve().parents[3] / "packages" / "core" / "test-vectors"


def load(name):
    return json.loads((VECTORS / name).read_text(encoding="utf-8"))


class CanonicalJson(unittest.TestCase):
    def test_valid(self):
        for c in load("canonical-json.json")["valid"]:
            with self.subTest(c["name"]):
                value = parse_json_bytes(bytes.fromhex(c["inputHex"]))
                self.assertEqual(canonical_bytes(value).hex(), c["canonicalHex"])
                self.assertEqual(canonicalize(value), c["canonical"])
                self.assertEqual(sha256_hex(bytes.fromhex(c["canonicalHex"])), c["sha256"])

    def test_invalid(self):
        for c in load("canonical-json.json")["invalid"]:
            with self.subTest(c["name"]):
                with self.assertRaises(ProtocolError) as cm:
                    parse_json_bytes(bytes.fromhex(c["inputHex"]))
                self.assertEqual(cm.exception.code, c["error"])


class Ids(unittest.TestCase):
    def test_encoding(self):
        for c in load("ids.json")["id26"]:
            self.assertEqual(bytes_to_id26(bytes.fromhex(c["bytesHex"])), c["id"])

    def test_normalization(self):
        for c in load("ids.json")["normalize"]:
            text = bytes.fromhex(c["inputHex"]).decode("utf-8")
            self.assertEqual(normalize_id26(text), c["output"], text)


class RecordHashes(unittest.TestCase):
    def test_every_document_type(self):
        for c in load("record-hashes.json")["cases"]:
            with self.subTest(c["name"]):
                self.assertEqual(canonicalize(c["document"]), c["canonical"])
                self.assertEqual(record_hash(c["document"]), c["recordHash"])


class EffectiveStatus(unittest.TestCase):
    """Protocol 7.3, the same cases core tests."""

    S1, S2, Z = "0x" + "01" * 20, "0x" + "02" * 20, "0x" + "00" * 20

    def view(self, **over):
        v = {
            "record": {"kind": 2, "status": 1, "recordedAt": 200, "signer": self.S1},
            "change": {"ref": "0" * 64, "at": 0, "by": self.Z, "reasonCode": 0},
            "reattest": {"signer": self.Z, "at": 0},
        }
        for k, val in over.items():
            v[k] = {**v[k], **val}
        return v

    def signers(self, **inv):
        return lambda a: {"invalidFrom": inv.get({self.S1: "s1", self.S2: "s2"}.get(a, ""), 0)}

    def test_rules(self):
        self.assertEqual(effective_status(self.view(record={"kind": 0}), self.signers()), 0)
        self.assertEqual(effective_status(self.view(), self.signers()), 1)
        self.assertEqual(effective_status(self.view(), self.signers(s1=200)), 4)
        self.assertEqual(effective_status(self.view(), self.signers(s1=201)), 1)
        reattested = self.view(reattest={"signer": self.S2, "at": 300})
        self.assertEqual(effective_status(reattested, self.signers(s1=150)), 1)
        self.assertEqual(effective_status(reattested, self.signers(s1=150, s2=300)), 4)
        revoked = self.view(record={"status": 3}, change={"by": self.S2, "at": 400, "reasonCode": 1})
        self.assertEqual(effective_status(revoked, self.signers()), 3)
        self.assertEqual(effective_status(revoked, self.signers(s2=400)), 1)


class Merkle(unittest.TestCase):
    """merkle.json: RFC 6962 roots and audit paths (protocol 6.4)."""

    def test_roots_and_paths(self):
        for t in load("merkle.json")["trees"]:
            leaves = [bytes.fromhex(x) for x in t["leaves"]]
            with self.subTest(size=t["size"]):
                self.assertEqual(len(leaves), t["size"])
                self.assertEqual(merkle.root(leaves).hex(), t["root"])
                for p in t["proofs"]:
                    path = [bytes.fromhex(x) for x in p["path"]]
                    self.assertEqual([x.hex() for x in merkle.audit_path(p["index"], leaves)], p["path"])
                    self.assertTrue(merkle.verify_inclusion(leaves[p["index"]], p["index"], t["size"], path, bytes.fromhex(t["root"])))

    def test_paths_do_not_lead_elsewhere(self):
        for t in load("merkle.json")["trees"]:
            leaves = [bytes.fromhex(x) for x in t["leaves"]]
            root = bytes.fromhex(t["root"])
            for p in t["proofs"]:
                i, path = p["index"], [bytes.fromhex(x) for x in p["path"]]
                with self.subTest(size=t["size"], index=i):
                    if t["size"] > 1:
                        self.assertFalse(merkle.verify_inclusion(leaves[i], (i + 1) % t["size"], t["size"], path, root))
                        self.assertFalse(merkle.verify_inclusion(leaves[(i + 1) % t["size"]], i, t["size"], path, root))
                    self.assertFalse(merkle.verify_inclusion(leaves[i], i, t["size"], path + [root], root))
                    self.assertFalse(merkle.verify_inclusion(leaves[i], t["size"], t["size"], path, root))


class Seal(unittest.TestCase):
    """seal.json: leaf hashes, root, seal document hash, audit paths, and the leaf list (8.5)."""

    v = load("seal.json")

    def logs(self):
        return [{k: x[k] for k in x if k != "leafHash"} for x in self.v["logs"]]

    def test_leaf_hashes(self):
        for x in self.v["logs"]:
            self.assertEqual(seal.leaf_hash(x).hex(), x["leafHash"])

    def test_root_and_hash(self):
        self.assertEqual(seal.root(self.logs()), self.v["seal"]["root"])
        self.assertEqual(seal.seal_hash(self.v["seal"]), self.v["sealHash"])

    def test_paths(self):
        leaves = [bytes.fromhex(x["leafHash"]) for x in self.v["logs"]]
        root = bytes.fromhex(self.v["seal"]["root"])
        for p in self.v["proofs"]:
            path = [bytes.fromhex(x) for x in p["path"]]
            self.assertEqual([x.hex() for x in merkle.audit_path(p["index"], leaves)], p["path"])
            self.assertTrue(merkle.verify_inclusion(leaves[p["index"]], p["index"], self.v["seal"]["count"], path, root))

    def test_leaf_list_checks_against_the_seal(self):
        seal.check_leaf_list(self.v["seal"], self.logs())

    def test_altered_leaf_lists_fail(self):
        logs = self.logs()
        cases = {
            "a log removed": logs[:-1],
            "two logs swapped": [logs[1], logs[0], *logs[2:]],
            "a log's data changed": [*logs[:3], {**logs[3], "data": logs[3]["data"][:-2] + "00"}],
            "a log's time changed": [{**logs[0], "blockTimestamp": logs[0]["blockTimestamp"] + 1}, *logs[1:]],
            "another issuer's log": [*logs[:3], {**logs[3], "topics": [logs[3]["topics"][0], "00" * 31 + "02", *logs[3]["topics"][2:]]}],
        }
        for name, altered in cases.items():
            with self.subTest(name), self.assertRaises(ProtocolError):
                seal.check_leaf_list(self.v["seal"], altered)


class Verdicts(unittest.TestCase):
    """verdicts/*.json: the verdict, every check's id and outcome in order, the record hash, the
    status, and the batch history, with chain reads answered by replaying the scenario's logs."""

    def test_every_scenario(self):
        files = sorted((VECTORS / "verdicts").glob("*.json"))
        verdicts = {json.loads(p.read_text(encoding="utf-8"))["expected"]["verdict"] for p in files}
        self.assertEqual(verdicts, {"VALID", "VALID_SUPERSEDED", "REVOKED", "PENDING", "INVALID", "NOT_FOUND", "ERROR"})
        for path in files:
            v = json.loads(path.read_text(encoding="utf-8"))
            with self.subTest(path.name):
                got = scenario.summary(scenario.run(v))
                self.assertEqual(got, v["expected"])
                self.assertEqual(list(got["checks"]), list(v["expected"]["checks"]), "check order")


if __name__ == "__main__":
    unittest.main()
