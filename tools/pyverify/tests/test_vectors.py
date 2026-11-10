"""pyverify against the protocol's test vectors (packages/core/test-vectors)."""

import json
import pathlib
import unittest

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


if __name__ == "__main__":
    unittest.main()
