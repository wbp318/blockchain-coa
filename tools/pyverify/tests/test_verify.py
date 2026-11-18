"""Verification (protocol 6.7) beyond the verdict vectors: each scenario here starts from the
VALID vector and changes one thing, with the registry's logs built to match."""

import copy
import json
import unittest

from pyverify import merkle, scenario
from pyverify.canonical import record_hash
from pyverify.chain import ZERO, Network
from pyverify.registry import LogReader
from pyverify.verify import parse_link, verify_bundle, verify_file
from tests.logs import VECTORS, load, metadata_updated, recorded, signer_invalidated, signer_set

VALID = json.loads((VECTORS / "verdicts" / "VALID.json").read_text(encoding="utf-8"))
KEY = "8453:0x1111111111111111111111111111111111111111"
LOGS = VALID["chain"]["registries"][KEY]
S1 = "0x0101010101010101010101010101010101010101"
S2 = "0x0202020202020202020202020202020202020202"
BATCH = "f7113139c262e7d1fa2a40e6889d37a4fa06ebd7091acced47fc3aa1decf7fb5"
COA_AT = 1794236460


def world(change_record=None, change_bundle=None, before_coa=(), after_coa=(), coa_batch=BATCH, metadata=None):
    """The VALID scenario with its record changed (and re-recorded under its new hash)."""
    s = copy.deepcopy(VALID)
    b = s["input"]["bundle"]
    if change_record:
        change_record(b["record"])
    b["recordHash"] = record_hash(b["record"])
    logs = copy.deepcopy(LOGS[:3])
    if metadata is not None:
        b["issuerMetadata"] = metadata
        logs.append(metadata_updated(102, 1794154200, 1, record_hash(metadata), index=1))
        s["documents"] = {k: json.dumps(metadata) for k in s["documents"]}
    logs += list(before_coa)
    rec = b["record"]
    sup = rec["report"].get("supersedes", {}).get("recordHash", ZERO)
    logs.append(recorded(103, COA_AT, 1, b["recordHash"], S1, kind=2, purpose=1, batch_ref=coa_batch,
                         file_hash=rec["file"]["sha256"], supersedes=sup))
    logs += list(after_coa)
    s["chain"]["registries"][KEY] = logs
    if change_bundle:
        change_bundle(b)
    return s


def outcomes(result):
    return {c["id"]: c["outcome"] for c in result["checks"]}


class Checks(unittest.TestCase):
    def test_world_is_valid(self):
        r = scenario.run(world())
        self.assertEqual(scenario.summary(r)["checks"], VALID["expected"]["checks"])
        self.assertEqual(r["verdict"], "VALID")

    def test_bundle_schema_failure_checks_nothing_else(self):
        for name, change in {
            "an unknown member": lambda b: b.update(extra=1),
            "no issuerMetadata": lambda b: b.pop("issuerMetadata"),
            "a malformed anchor": lambda b: b["anchor"].update(recordedAt=1794236460),
            "an empty proofs list": lambda b: b["batch"].update(proofs=[]),
        }.items():
            with self.subTest(name):
                r = scenario.run(world(change_bundle=change))
                self.assertEqual(r["verdict"], "INVALID")
                self.assertEqual(outcomes(r), {"bundle.schema": "fail"})

    def test_record_schema_failure(self):
        r = scenario.run(world(change_bundle=lambda b: b["record"].update(extra=1)))
        self.assertEqual(r["verdict"], "INVALID")
        self.assertEqual(outcomes(r), {"bundle.schema": "pass", "record.schema": "fail"})

    def test_link_for_another_coa(self):
        s = world()
        s["input"]["id"] = "3N8KQ2T7VWXYZ0123456789ABD"
        r = scenario.run(s)
        self.assertEqual((r["verdict"], outcomes(r)["record.id"]), ("INVALID", "fail"))
        s["input"]["id"] = "3n8kq2t7vwxyzo123456789abc"  # normalized per 6.1
        self.assertEqual(scenario.run(s)["verdict"], "VALID")

    def test_file_hash_in_bundle_mode(self):
        s = world()
        s["input"]["mode"] = "bundle"
        s["input"]["fileHex"] = load("verdicts/VALID-file-only.json")["input"]["fileHex"]
        r = scenario.run(s)
        self.assertEqual((r["verdict"], outcomes(r)["file.hash"]), ("VALID", "pass"))
        self.assertNotIn("record.id", outcomes(r))
        s["input"]["fileHex"] += "0a"
        r = scenario.run(s)
        self.assertEqual((r["verdict"], outcomes(r)["file.hash"]), ("INVALID", "fail"))

    def test_bundle_mode_is_never_pending(self):
        s = load("verdicts/PENDING.json")
        s["input"]["mode"] = "bundle"
        self.assertEqual(scenario.run(s)["verdict"], "INVALID")
        s = load("verdicts/PENDING.json")
        s["now"] += 86401
        self.assertEqual(scenario.run(s)["verdict"], "INVALID")

    def test_time_issue_and_intake_timing_warn(self):
        def late(rec):
            rec["report"]["issuedAt"] = "2026-11-07T15:00:00Z"
            rec["sample"]["receivedAt"] = "2026-11-08T09:00:00Z"

        r = scenario.run(world(late))
        o = outcomes(r)
        self.assertEqual((r["verdict"], o["time.issue"], o["intake.timing"]), ("VALID", "warn", "warn"))

    def test_no_intake_named(self):
        r = scenario.run(world(lambda rec: rec["sample"].pop("intake")))
        o = outcomes(r)
        self.assertEqual((o["intake.exists"], o["intake.batch"], o["intake.timing"]), ("warn", "skip", "skip"))

    def test_intake_on_another_batch(self):
        r = scenario.run(world(coa_batch="ab" * 32))
        o = outcomes(r)
        self.assertEqual((r["verdict"], o["intake.batch"], o["batch.proof"], o["batch.history"]), ("VALID", "fail", "fail", "skip"))
        self.assertNotIn("history", r)

    def test_results_consistency_warns(self):
        def wrong_total(rec):
            rec["results"]["summary"]["totalDelta9Thc"]["value"] = "0.30"

        def failing_panel(rec):
            rec["results"]["panels"][1]["status"] = "fail"

        def analyte_over_limit(rec):
            a = rec["results"]["panels"][0]["analytes"][0]
            a.update(limit={"value": "0.20", "unit": "%"}, status="pass")

        for change in (wrong_total, failing_panel, analyte_over_limit):
            with self.subTest(change.__name__):
                r = scenario.run(world(change))
                self.assertEqual((r["verdict"], outcomes(r)["results.consistency"]), ("VALID", "warn"))

    def test_within_rounding_passes(self):
        def rounded(rec):
            s = rec["results"]["summary"]
            s["thca"]["value"] = "0.15"
            s["totalDelta9Thc"]["value"] = "0.34"  # 0.21 + 0.877 x 0.15 = 0.34155

        self.assertEqual(outcomes(scenario.run(world(rounded)))["results.consistency"], "pass")

    def test_no_tracking_key(self):
        r = scenario.run(world(lambda rec: rec["sample"].pop("tracking"), coa_batch=ZERO))
        o = outcomes(r)
        self.assertEqual((r["verdict"], o["batch.proof"], o["batch.history"]), ("VALID", "skip", "skip"))
        r = scenario.run(world(lambda rec: rec["sample"].pop("tracking")))
        self.assertEqual(outcomes(r)["batch.proof"], "fail")

    def test_missing_or_wrong_batch_proof(self):
        for name, change in {
            "no proof": lambda b: b.pop("batch"),
            "a proof under an unknown key": lambda b: b["batch"]["proofs"][0].update(keyId="k2"),
            "another authority's proof only": lambda b: b["batch"]["proofs"][0]["authority"].update(issuerId=2),
            "a wrong signature": lambda b: b["batch"]["proofs"][0].update(sigma=load("batch-refs.json")["cases"][2]["sigma"]),
        }.items():
            with self.subTest(name):
                r = scenario.run(world(change_bundle=change))
                o = outcomes(r)
                self.assertEqual((r["verdict"], o["batch.proof"], o["batch.history"]), ("VALID", "fail", "skip"))

    def test_lost_key_warns(self):
        meta = copy.deepcopy(VALID["input"]["bundle"]["issuerMetadata"])
        meta["vrfKeys"][0].update(status="lost", lostAt="2026-11-08T00:00:00Z")
        r = scenario.run(world(metadata=meta))
        o = outcomes(r)
        self.assertEqual((r["verdict"], o["batch.proof"], o["batch.history"], o["issuer.binding"]), ("VALID", "warn", "pass", "pass"))
        self.assertEqual(len(r["history"]), 2)

    def test_metadata_not_on_record(self):
        def other(b):
            b["issuerMetadata"]["name"] = "Someone Else LLC"

        s = world(change_bundle=other)
        s["documents"] = {}
        r = scenario.run(s)
        o = outcomes(r)
        self.assertEqual((r["verdict"], o["batch.proof"], o["issuer.binding"]), ("VALID", "fail", "warn"))
        # the fetched document, which is on record, stands in for the bundle's
        r = scenario.run(world(change_bundle=other))
        self.assertEqual(outcomes(r)["batch.proof"], "pass")

    def test_evidence_inclusion(self):
        leaf = next(c["document"] for c in load("record-hashes.json")["cases"] if c["name"] == "evidence leaf")
        lh = record_hash(leaf)
        other = bytes(32)
        root = merkle.root([bytes.fromhex(lh), other]).hex()
        proof = {"leaf": leaf, "leafHash": lh, "root": root, "index": 0, "size": 2,
                 "path": [x.hex() for x in merkle.audit_path(0, [bytes.fromhex(lh), other])]}

        def listed(rec):
            rec["evidence"] = [{"leaf": lh, "kind": "raw-data"}]

        early = [recorded(102, 1794154200, 1, root, S1, kind=3, index=1)]
        late = [recorded(104, COA_AT + 60, 1, root, S1, kind=3)]
        cases = {
            "listed and recorded": (world(listed, before_coa=early), [proof], "pass"),
            "recorded after the COA": (world(listed, after_coa=late), [proof], "warn"),
            "not listed": (world(before_coa=early), [proof], "fail"),
            "root not recorded": (world(listed), [proof], "fail"),
            "a wrong path": (world(listed, before_coa=early), [{**proof, "path": [lh]}], "fail"),
            "none supplied": (world(listed, before_coa=early), [], "skip"),
        }
        for name, (s, proofs, expected) in cases.items():
            with self.subTest(name):
                inp = s["input"]
                r = verify_bundle(inp["bundle"], s["trust"], scenario.network_of(s["chain"]), s["now"],
                                  link={"id": inp["id"], "baseUrl": inp["baseUrl"]}, evidence=proofs,
                                  fetch=scenario.fetcher_of(s["documents"]))
                self.assertEqual((r["verdict"], outcomes(r)["evidence.inclusion"]), ("VALID", expected))

    def test_old_record_without_a_seal_warns(self):
        s = world()
        s["now"] += 3 * 86400
        self.assertEqual(outcomes(scenario.run(s))["seal.inclusion"], "warn")

    def test_revoked_notice(self):
        s = load("verdicts/REVOKED.json")
        del s["input"]["bundle"]["revocation"]
        self.assertEqual(scenario.run(s)["status"]["notice"], "absent")
        s = load("verdicts/REVOKED.json")
        s["input"]["bundle"]["revocation"]["reason"] = "Something else."
        r = scenario.run(s)
        self.assertEqual((r["verdict"], r["status"]["notice"]), ("REVOKED", "mismatch"))


class Binding(unittest.TestCase):
    def test_pinned_issuer_with_the_host_unreachable_warns(self):
        s = world()
        s["documents"] = {}
        r = scenario.run(s)
        self.assertEqual((r["verdict"], outcomes(r)["issuer.binding"]), ("VALID", "warn"))

    def test_issuer_resolved_from_the_domain(self):
        s = world()
        s["trust"] = {"resolvedFromDomain": True}
        r = scenario.run(s)
        self.assertEqual((r["verdict"], outcomes(r)["issuer.binding"]), ("VALID", "pass"))

    def test_resolved_binding_is_core(self):
        s = world()
        s["trust"]["resolvedFromDomain"] = True
        s["documents"] = {}
        self.assertEqual(scenario.run(s)["verdict"], "ERROR")
        s = world()
        s["trust"]["resolvedFromDomain"] = True
        s["input"]["baseUrl"] = "https://verify.other.example"
        s["documents"] = {"https://verify.other.example/.well-known/coa-issuer.json": VALID["documents"][next(iter(VALID["documents"]))]}
        r = scenario.run(s)
        self.assertEqual((r["verdict"], outcomes(r)["issuer.binding"]), ("INVALID", "fail"))


class Chain(unittest.TestCase):
    def test_a_chain_that_misreports_effective_status_is_an_error(self):
        class Lying(LogReader):
            def get_record(self, issuer_id, record_hash):
                v = super().get_record(issuer_id, record_hash)
                if v is not None:
                    v["effective"] = 1
                return v

        s = load("verdicts/INVALID-void.json")
        net = Network({(8453, KEY.split(":")[1]): Lying(s["chain"]["registries"][KEY], finalized_timestamp=1)})
        r = scenario.run(s, network=net)
        self.assertEqual(r["verdict"], "ERROR")
        self.assertIn("effective status", r["error"])

    def test_file_only_follows_supersedes_past_a_void_record(self):
        s = load("verdicts/VALID-file-only.json")
        logs = copy.deepcopy(s["chain"]["registries"][KEY])
        coa = "50562ff33d696a1caf47f5db0dff8849f8b707bc0373e932e8e9838a1ee8bc5a"
        fixed = "cd" * 32
        file_hash = "ac9c2a3a6a91364c38e5df4d0eeac83f060b934a8220c521384c9132613f089d"
        logs += [
            signer_set(104, COA_AT + 100, 1, S2, COA_AT + 100),
            recorded(105, COA_AT + 200, 1, fixed, S2, kind=2, purpose=1, batch_ref=BATCH, file_hash=file_hash, supersedes=coa),
            signer_invalidated(106, COA_AT + 300, 1, S2, COA_AT + 150),
        ]
        net = Network({(8453, KEY.split(":")[1]): LogReader(logs, finalized_timestamp=s["chain"]["finalizedTimestamp"])})
        r = verify_file(bytes.fromhex(s["input"]["fileHex"]), s["trust"], net, s["now"])
        self.assertEqual((r["verdict"], r["recordHash"], r["status"]["effective"]), ("VALID", coa, "active"))


class Links(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(parse_link("HTTPS://VERIFY.EXAMPLELAB.COM/V/3N8KQ2T7VWXYZ0123456789ABC"),
                         {"baseUrl": "https://verify.examplelab.com", "id": "3N8KQ2T7VWXYZ0123456789ABC"})
        self.assertEqual(parse_link("https://labs.example/coa/v/3n8kq2t7vwxyzo123456789abc?utm=1#x"),
                         {"baseUrl": "https://labs.example/coa", "id": "3N8KQ2T7VWXYZ0123456789ABC"})
        self.assertIsNone(parse_link("https://verify.examplelab.com/x/3N8KQ2T7VWXYZ0123456789ABC"))
        self.assertIsNone(parse_link("https://verify.examplelab.com/v/8N8KQ2T7VWXYZ0123456789ABC"))


if __name__ == "__main__":
    unittest.main()
