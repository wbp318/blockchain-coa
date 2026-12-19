"""Document shapes (protocol 6.2 to 6.6, 7.2, 8.5).

pyverify's shapes are written from docs/protocol.md. The JSON Schema in packages/core/json-schema
is published beside it (Appendix C); these tests check that the two agree on every member, which
members are required, every enumeration and constant, and the array and integer bounds, so a
drift between the document and the schemas shows up here. The cross-member rules, which JSON
Schema cannot express, are tested by example."""

import copy
import json
import pathlib
import unittest

from pyverify import schema
from pyverify.schema import SchemaError
from tests.logs import load

SCHEMAS = pathlib.Path(__file__).resolve().parents[3] / "packages" / "core" / "json-schema"

SHAPES = {
    "coa-record": schema.COA_RECORD,
    "intake-record": schema.INTAKE_RECORD,
    "evidence-leaf": schema.EVIDENCE_LEAF,
    "evidence-proof": schema.EVIDENCE_PROOF,
    "issuer-metadata": schema.ISSUER_METADATA,
    "revocation-notice": schema.REVOCATION,
    "seal-document": schema.SEAL,
    "seal-proof": schema.SEAL_PROOF,
    "coa-bundle": schema.COA_BUNDLE,
    "intake-bundle": schema.INTAKE_BUNDLE,
}
BUNDLE_RECORD = {"coa-bundle": schema.COA_RECORD, "intake-bundle": schema.INTAKE_RECORD}


def documents():
    return {c["document"]["type"]: c["document"] for c in load("record-hashes.json")["cases"]}


class ReportLanguage(unittest.TestCase):
    """`report.language` (6.2.1): an optional BCP 47 tag, the same shape in both implementations."""

    def record(self, language):
        r = copy.deepcopy(documents()["coa"])
        if language is None:
            r["report"].pop("language", None)
        else:
            r["report"]["language"] = language
        return r

    def test_valid_tags_and_absence(self):
        for tag in (None, "es", "en-US", "zh-Hans-CN", "es-419"):
            schema.COA_RECORD.validate(self.record(tag), "$")

    def test_invalid_tags(self):
        for tag in ("", "e", "en US", "en_US", "en-" + "abcdefgh-" * 4 + "ab"):
            with self.assertRaises(SchemaError, msg=repr(tag)):
                schema.COA_RECORD.validate(self.record(tag), "$")


class AgreesWithJsonSchema(unittest.TestCase):
    def compare(self, js, shape, path, bundle):
        if isinstance(shape, schema.Present):
            shape = BUNDLE_RECORD[bundle]
        if isinstance(shape, schema.Obj):
            self.assertEqual(js["type"], "object", path)
            members = set(shape.required) | set(shape.optional) | ({"ext"} if shape.ext else set())
            self.assertEqual(set(js["properties"]), members, path)
            self.assertEqual(set(js.get("required", [])), set(shape.required), path)
            for k, sub in {**shape.required, **shape.optional}.items():
                self.compare(js["properties"][k], sub, f"{path}.{k}", bundle)
        elif isinstance(shape, schema.Arr):
            self.assertEqual(js["type"], "array", path)
            self.assertEqual(js.get("minItems", 0), shape.min_items, path)
            self.assertEqual(js.get("maxItems"), shape.max_items, path)
            self.compare(js["items"], shape.item, f"{path}[]", bundle)
        elif isinstance(shape, schema.Str):
            self.assertEqual(js["type"], "string", path)
            self.assertEqual(js.get("const"), shape.const, path)
            self.assertEqual(set(js.get("enum", [])), set(shape.enum or []), path)
        elif isinstance(shape, schema.Int):
            self.assertIn(js["type"], ("integer", "number"), path)
            if "const" in js or "enum" in js:
                self.assertEqual(js.get("const"), shape.const, path)
                self.assertEqual(set(js.get("enum", [])), set(shape.enum or []), path)
            else:
                self.assertEqual(js["minimum"], shape.minimum, path)
                self.assertEqual(js["maximum"], shape.maximum, path)
        else:
            self.fail(f"{path}: unexpected shape {shape!r}")

    def test_every_document(self):
        for name, shape in SHAPES.items():
            with self.subTest(name):
                js = json.loads((SCHEMAS / f"{name}.schema.json").read_text(encoding="utf-8"))
                self.compare(js, shape, name, name)
        self.assertEqual({p.name.removesuffix(".schema.json") for p in SCHEMAS.glob("*.schema.json")}, set(SHAPES))


class Rules(unittest.TestCase):
    """The document conventions and cross-member rules, by example."""

    def rejects(self, shape, doc, why):
        with self.assertRaises(SchemaError, msg=why):
            shape.validate(doc, "$")

    def test_the_vectors_documents_conform(self):
        docs = documents()
        for t, shape in {"coa": schema.COA_RECORD, "intake": schema.INTAKE_RECORD, "evidence": schema.EVIDENCE_LEAF,
                         "issuer": schema.ISSUER_METADATA, "revocation": schema.REVOCATION, "seal": schema.SEAL}.items():
            with self.subTest(t):
                shape.validate(docs[t], "$")

    def test_coa_record(self):
        coa = documents()["coa"]
        a = copy.deepcopy(coa)
        a["report"]["number"] = ""
        self.rejects(schema.COA_RECORD, a, "an empty string")
        a = copy.deepcopy(coa)
        a["unknown"] = 1
        self.rejects(schema.COA_RECORD, a, "a member not defined")
        a = copy.deepcopy(coa)
        a["ext"] = {"anything": [1, "x"]}
        schema.COA_RECORD.validate(a, "$")
        a = copy.deepcopy(coa)
        a["report"]["supersedes"] = {"recordHash": "a" * 64, "coaId": coa["coaId"], "reasonCode": "other", "reason": "x"}
        a["report"]["revision"] = 0
        self.rejects(schema.COA_RECORD, a, "a supersession at revision 0")
        a = copy.deepcopy(coa)
        a["sample"]["sampler"] = {}
        self.rejects(schema.COA_RECORD, a, "a sampler with neither name nor id")
        a = copy.deepcopy(coa)
        a["results"]["panels"][0]["analytes"] = [{"name": "THC", "qualifier": "eq"}]
        self.rejects(schema.COA_RECORD, a, "qualifier eq without a value")
        a = copy.deepcopy(coa)
        a["report"]["issuedAt"] = "2026-02-30T00:00:00Z"
        self.rejects(schema.COA_RECORD, a, "a day that does not exist")
        a = copy.deepcopy(coa)
        a["coaId"] = coa["coaId"].lower()
        self.rejects(schema.COA_RECORD, a, "an Id26 not in canonical form")
        a = copy.deepcopy(coa)
        a["file"]["sha256"] = "a" * 64 + "\n"
        self.rejects(schema.COA_RECORD, a, "a hash with a trailing newline")
        a = copy.deepcopy(coa)
        a["parties"] = []
        self.rejects(schema.COA_RECORD, a, "an optional array present and empty")

    def test_evidence_manifest(self):
        leaf = documents()["evidence"]
        entry = {"size": 1, "sha256": "a" * 64}
        for name, paths in {
            "unsorted": ["b", "a"],
            "duplicate": ["a", "a"],
            "an empty segment": ["a//b"],
            "a dot segment": ["a/./b"],
            "a parent segment": ["../a"],
            "absolute": ["/a"],
            "a backslash": ["a\\b"],
        }.items():
            a = copy.deepcopy(leaf)
            a["kind"] = "raw-data"
            a["manifest"] = [{"path": p, **entry} for p in paths]
            self.rejects(schema.EVIDENCE_LEAF, a, name)
        a = copy.deepcopy(leaf)
        a["kind"] = "raw-data"
        a["manifest"] = [{"path": p, **entry} for p in ["Z", "a", "\U0001f600", "ａ"]]
        self.rejects(schema.EVIDENCE_LEAF, a, "UTF-16 order, not code point order")
        a["manifest"] = [{"path": p, **entry} for p in ["Z", "a", "ａ", "\U0001f600"]]
        schema.EVIDENCE_LEAF.validate(a, "$")
        a = copy.deepcopy(leaf)
        a["kind"] = "audit-log"
        a["manifest"] = [{"path": "audit-log/10-19", "size": 10, "sha256": "a" * 64}]
        schema.EVIDENCE_LEAF.validate(a, "$")
        a["manifest"][0]["size"] = 9
        self.rejects(schema.EVIDENCE_LEAF, a, "an audit-log size that is not last - first + 1")
        a["manifest"][0] = {"path": "audit-log/010-19", "size": 10, "sha256": "a" * 64}
        self.rejects(schema.EVIDENCE_LEAF, a, "a leading zero")

    def test_issuer_metadata(self):
        meta = documents()["issuer"]
        key = {"id": "k1", "alg": "bls12381-basic-v1", "publicKey": "a" * 96, "status": "active", "validFrom": "2026-11-01T00:00:00Z"}
        for name, change in {
            "two active keys": {"vrfKeys": [key, {**key, "id": "k2"}]},
            "duplicate key ids": {"vrfKeys": [key, {**key, "status": "retired"}]},
            "lost without lostAt": {"vrfKeys": [{**key, "status": "lost"}]},
            "lostAt without lost": {"vrfKeys": [{**key, "lostAt": "2026-11-02T00:00:00Z"}]},
            "a trailing slash": {"verifyBaseUrl": "https://verify.examplelab.com/"},
            "a query": {"verifyBaseUrl": "https://verify.examplelab.com?x=1"},
            "a user name": {"verifyBaseUrl": "https://me@verify.examplelab.com"},
            "plain http": {"verifyBaseUrl": "http://verify.examplelab.com"},
            "an uppercase host": {"verifyBaseUrl": "https://Verify.examplelab.com"},
            "an uppercase domain": {"domain": "Examplelab.com"},
            "toBlock before fromBlock": {"registries": [{"chainId": 1, "address": "0x" + "1" * 40, "issuerId": 1, "role": "records", "fromBlock": 5, "toBlock": 4}]},
            "no registries": {"registries": []},
        }.items():
            with self.subTest(name):
                self.rejects(schema.ISSUER_METADATA, {**copy.deepcopy(meta), **change}, name)
        for url in ("http://localhost:5173", "http://127.0.0.1", "https://verify.examplelab.com:8443/coa"):
            schema.ISSUER_METADATA.validate({**copy.deepcopy(meta), "verifyBaseUrl": url}, "$")

    def test_seal_documents_and_proofs(self):
        v = load("seal.json")
        self.rejects(schema.SEAL, {**v["seal"], "toBlock": 99}, "toBlock before fromBlock")
        self.rejects(schema.SEAL, {**v["seal"], "count": 0}, "a count of 0")
        log = {k: x for k, x in v["logs"][3].items() if k != "leafHash"}
        proof = {"seal": v["seal"], "log": log, "index": 3, "path": v["proofs"][3]["path"],
                 "anchor": {"chainId": 1, "registry": "0x" + "2" * 40, "issuerId": 7, "txHash": "0x" + "a" * 64}}
        schema.SEAL_PROOF.validate(proof, "$")
        schema.SEAL_PROOF.validate({**proof, "log": {**log, "data": ""}}, "$")
        self.rejects(schema.SEAL_PROOF, {**proof, "index": 4}, "index not below count")
        self.rejects(schema.SEAL_PROOF, {**proof, "log": {**log, "blockNumber": 104}}, "a block outside the range")
        self.rejects(schema.SEAL_PROOF, {**proof, "log": {**log, "topics": []}}, "no topics")
        self.rejects(schema.SEAL_PROOF, {**proof, "log": {**log, "topics": log["topics"] * 2}}, "eight topics")
        self.rejects(schema.SEAL_PROOF, {**proof, "log": {**log, "data": "abc"}}, "half a byte")


if __name__ == "__main__":
    unittest.main()
