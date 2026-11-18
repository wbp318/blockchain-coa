"""The batch reference (protocol 6.3) and BLS12-381 against packages/core/test-vectors/batch-refs.json."""

import json
import pathlib
import unittest

from pyverify import bls
from pyverify.batchref import batch_message, batch_ref, normalize_tracking_id, verify_proof
from pyverify.canonical import ProtocolError

VECTORS = pathlib.Path(__file__).resolve().parents[3] / "packages" / "core" / "test-vectors"


V = json.loads((VECTORS / "batch-refs.json").read_text(encoding="utf-8"))


def tracking_of(case):
    t = case["tracking"]
    return {"scheme": t["scheme"], "jurisdiction": t["jurisdiction"], "id": bytes.fromhex(t["idHex"]).decode("utf-8")}


class BatchRefVectors(unittest.TestCase):
    v = V
    secret_key = int(V["secretKeyHex"], 16)

    def test_ciphersuite(self):
        self.assertEqual(self.v["ciphersuite"].encode("ascii"), bls.DST)

    def test_public_key(self):
        self.assertEqual(bls.public_key(self.secret_key).hex(), self.v["publicKey"])

    def test_normalized_id_message_and_reference(self):
        for i, c in enumerate(self.v["cases"]):
            with self.subTest(i):
                t = tracking_of(c)
                normalized = normalize_tracking_id(t["scheme"], t["id"])
                self.assertEqual(normalized, c["normalizedId"])
                self.assertEqual(batch_message(t["scheme"], t["jurisdiction"], normalized).hex(), c["messageHex"])
                self.assertEqual(batch_ref(bytes.fromhex(c["sigma"])), c["batchRef"])

    def test_sign(self):
        signed = {}
        for i, c in enumerate(self.v["cases"]):
            with self.subTest(i):
                message = bytes.fromhex(c["messageHex"])
                if message not in signed:
                    signed[message] = bls.sign(self.secret_key, message).hex()
                self.assertEqual(signed[message], c["sigma"])

    def test_verify_proof(self):
        for i, c in enumerate(self.v["cases"]):
            with self.subTest(i):
                self.assertTrue(verify_proof(self.v["publicKey"], tracking_of(c), c["sigma"]))

    def test_invalid_tracking_ids(self):
        sigma = self.v["cases"][0]["sigma"]
        for c in self.v["invalidTrackingIds"]:
            text = bytes.fromhex(c["idHex"]).decode("utf-8")
            with self.subTest(c["scheme"], id=text):
                with self.assertRaises(ProtocolError):
                    normalize_tracking_id(c["scheme"], text)
                tracking = {"scheme": c["scheme"], "jurisdiction": "US-TX", "id": text}
                self.assertFalse(verify_proof(self.v["publicKey"], tracking, sigma))

    def test_rejected_proofs(self):
        for c in self.v["rejectedProofs"]:
            with self.subTest(c["name"]):
                self.assertFalse(verify_proof(c["publicKey"], c["tracking"], c["sigma"]))


class Encodings(unittest.TestCase):
    """Inputs refused before any pairing: verify() answers False and never raises."""

    PK = bytes.fromhex(V["publicKey"])
    SIGMA = bytes.fromhex(V["cases"][0]["sigma"])
    MESSAGE = bytes.fromhex(V["cases"][0]["messageHex"])

    def test_round_trip(self):
        self.assertEqual(bls.encode_g1(bls.decode_g1(self.PK)), self.PK)
        self.assertEqual(bls.encode_g2(bls.decode_g2(self.SIGMA)), self.SIGMA)
        self.assertEqual(bls.encode_g1(bls.G1).hex()[:8], "97f1d3a7")

    def test_non_canonical_public_key(self):
        x = int.from_bytes(self.PK, "big") & ((1 << 381) - 1)
        flags = self.PK[0] & 0xE0
        bad = bytearray((x + bls.P).to_bytes(48, "big"))
        self.assertEqual(bad[0] & 0xE0, 0)
        bad[0] |= flags
        with self.assertRaises(ValueError):
            bls.decode_g1(bytes(bad))
        self.assertFalse(bls.verify(bytes(bad), self.MESSAGE, self.SIGMA))

    def test_malformed(self):
        flipped = bytes([self.PK[0] ^ 0x20]) + self.PK[1:]  # the other y: -pk, a valid point
        cases = {
            "uncompressed flag cleared": (bytes([self.PK[0] & 0x7F]) + self.PK[1:], self.SIGMA),
            "short key": (self.PK[:47], self.SIGMA),
            "long signature": (self.PK, self.SIGMA + b"\x00"),
            "identity with sign bit": (bytes([0xE0]) + bytes(47), self.SIGMA),
            "identity with a stray bit": (bytes([0xC0]) + bytes(46) + b"\x01", self.SIGMA),
            "x not on the curve": (bytes([0x80]) + bytes(46) + b"\x01", self.SIGMA),
            "key as text": (self.PK.hex(), self.SIGMA),
            "signature as None": (self.PK, None),
        }
        for name, (pk, sig) in cases.items():
            with self.subTest(name):
                self.assertFalse(bls.verify(pk, self.MESSAGE, sig))
        self.assertNotEqual(bls.decode_g1(flipped), bls.decode_g1(self.PK))
        self.assertFalse(bls.verify(self.PK, "not bytes", self.SIGMA))

    def test_proof_hex(self):
        v = V
        c = v["cases"][0]
        t = tracking_of(c)
        self.assertFalse(verify_proof(v["publicKey"].upper(), t, c["sigma"]))
        self.assertFalse(verify_proof(v["publicKey"], t, c["sigma"].upper()))
        self.assertFalse(verify_proof(v["publicKey"], t, c["sigma"] + "\n"))
        self.assertFalse(verify_proof(v["publicKey"], {"scheme": "lot", "id": t["id"]}, c["sigma"]))
        self.assertFalse(verify_proof(v["publicKey"], {**t, "scheme": "unknown"}, c["sigma"]))


if __name__ == "__main__":
    unittest.main()
