"""Seal proofs in a bundle (seal.inclusion) and replay from seals alone (protocol 8.5)."""

import copy
import json
import unittest

from pyverify import merkle, scenario, seal
from pyverify.chain import Network
from pyverify.registry import LogReader
from pyverify.replay import ReplayError, replay, verify_replayed
from tests.logs import SEALER, VECTORS, load, seal_chain_logs

SCENARIOS = {p.name: json.loads(p.read_text(encoding="utf-8")) for p in sorted((VECTORS / "verdicts").glob("*.json"))}
ISSUER = SCENARIOS["VALID.json"]["trust"]["issuer"]
RECORDS_KEY = (ISSUER["chainId"], ISSUER["registry"])
SEAL_KEY = (SEALER["chainId"], SEALER["registry"])


def make_seals(logs, cut, issuer=ISSUER):
    """Two seals over a scenario's logs, split before log `cut`, chained by `prev`."""
    out, prev = [], None
    for part in (logs[:cut], logs[cut:]):
        s = {
            "type": "seal",
            "v": 1,
            "issuer": issuer,
            "fromBlock": part[0]["blockNumber"] if prev is None else out[-1]["seal"]["toBlock"] + 1,
            "toBlock": part[-1]["blockNumber"],
            "count": len(part),
            "root": seal.root(part),
        }
        if prev is not None:
            s["prev"] = prev
        out.append({"seal": s, "logs": part})
        prev = seal.seal_hash(s)
    return out


def seal_network(hashes, **kw):
    return Network({SEAL_KEY: LogReader(seal_chain_logs(hashes, **kw))})


class SealInclusion(unittest.TestCase):
    """The VALID scenario with a seal proof for its COA's Recorded event (seal.json)."""

    v = load("seal.json")

    def scenario_with(self, proofs, sealed=True, **seal_chain):
        s = copy.deepcopy(SCENARIOS["VALID.json"])
        s["input"]["bundle"]["seals"] = proofs
        chain = s["chain"]
        net = Network({
            RECORDS_KEY: LogReader(chain["registries"]["8453:" + ISSUER["registry"]], finalized_timestamp=chain["finalizedTimestamp"]),
            SEAL_KEY: LogReader(seal_chain_logs([self.v["sealHash"]] if sealed else [], **seal_chain)),
        })
        return scenario.run(s, network=net)

    def proof(self, **over):
        log = {k: x for k, x in self.v["logs"][3].items() if k != "leafHash"}
        p = {"seal": self.v["seal"], "log": log, "index": 3, "path": self.v["proofs"][3]["path"],
             "anchor": {**SEALER, "txHash": "0x" + "ab" * 32}}
        return {**p, **over}

    def outcome(self, result):
        return {c["id"]: c["outcome"] for c in result["checks"]}["seal.inclusion"]

    def test_a_valid_seal_proof_passes(self):
        r = self.scenario_with([self.proof()])
        self.assertEqual(r["verdict"], "VALID")
        expected = dict(SCENARIOS["VALID.json"]["expected"]["checks"], **{"seal.inclusion": "pass"})
        self.assertEqual({c["id"]: c["outcome"] for c in r["checks"]}, expected)
        sealed = next(c for c in r["checks"] if c["id"] == "seal.inclusion")["values"]["seals"][0]
        self.assertEqual(sealed["madeAt"], 1794236460)
        self.assertEqual(sealed["seal"], self.v["sealHash"])

    def test_an_invalid_seal_proof_fails_but_the_verdict_stands(self):
        cases = {
            "wrong path": self.proof(path=list(reversed(self.v["proofs"][3]["path"]))),
            "wrong index": self.proof(index=2),
            "another record's log": self.proof(log={k: x for k, x in self.v["logs"][2].items() if k != "leafHash"}, index=2,
                                               path=self.v["proofs"][2]["path"]),
        }
        for name, p in cases.items():
            with self.subTest(name):
                r = self.scenario_with([p])
                self.assertEqual(self.outcome(r), "fail")
                self.assertEqual(r["verdict"], "VALID")

    def test_a_seal_not_on_the_seal_chain_fails(self):
        self.assertEqual(self.outcome(self.scenario_with([self.proof()], sealed=False)), "fail")

    def test_a_void_seal_fails(self):
        self.assertEqual(self.outcome(self.scenario_with([self.proof()], invalidate_from=1793000012)), "fail")

    def test_a_proof_from_a_sealer_not_accepted_is_ignored(self):
        p = self.proof(anchor={**SEALER, "issuerId": 8, "txHash": "0x" + "ab" * 32})
        self.assertEqual(self.outcome(self.scenario_with([p])), "skip")


class Replay(unittest.TestCase):
    def test_the_vectors_seal_replays_to_the_valid_verdict(self):
        v = load("seal.json")
        leaves = [{"seal": v["seal"], "logs": [{k: x for k, x in log.items() if k != "leafHash"} for log in v["logs"]]}]
        s = SCENARIOS["VALID.json"]
        rep = replay(leaves, ISSUER, seal_network([v["sealHash"]]), metadata=s["input"]["bundle"]["issuerMetadata"])
        inp = s["input"]
        r = verify_replayed(inp["bundle"], rep, s["now"], link={"id": inp["id"], "baseUrl": inp["baseUrl"]},
                            fetch=scenario.fetcher_of(s["documents"]))
        self.assertEqual(scenario.summary(r), s["expected"])
        self.assertEqual(r["replay"]["seals"][0]["hash"], v["sealHash"])

    def test_every_scenario_reaches_the_same_result_through_seals(self):
        for name, s in SCENARIOS.items():
            if s["chain"] is None:
                continue
            with self.subTest(name):
                # A lab with linked registries (6.5) is replayed registry by registry, each from
                # its own seals (8.5); verification reads each from its rebuilt state.
                readers = {}
                for key, logs in s["chain"]["registries"].items():
                    chain_id, registry = key.split(":")
                    issuer = {"chainId": int(chain_id), "registry": registry, "issuerId": int(logs[0]["topics"][1], 16)}
                    leaves = make_seals(logs, 2, issuer)
                    rep = replay(leaves, issuer, seal_network([seal.seal_hash(e["seal"]) for e in leaves]), sealers=[SEALER])
                    readers[(issuer["chainId"], issuer["registry"])] = rep.reader
                net = Network(readers)
                self.assertEqual(scenario.summary(scenario.run(s, network=net)), s["expected"])

    def test_replay_refuses_seals_that_do_not_hold(self):
        s = SCENARIOS["VALID-reattested.json"]
        logs = s["chain"]["registries"]["8453:" + ISSUER["registry"]]
        good = make_seals(logs, 3)
        hashes = [seal.seal_hash(e["seal"]) for e in good]
        tampered = copy.deepcopy(good)
        tampered[1]["logs"][-1]["data"] = "00" * 32  # the re-attestation's signer
        no_prev = copy.deepcopy(good)
        del no_prev[1]["seal"]["prev"]
        cases = {
            "a leaf list altered": (tampered, hashes),
            "a seal missing": (good[1:], hashes),
            "a seal not recorded": (good, hashes[:1]),
            "a broken chain": (no_prev, hashes[:1] + [seal.seal_hash(no_prev[1]["seal"])]),
            "overlapping seals": (good + [make_seals(logs, 1)[1]], hashes + [seal.seal_hash(make_seals(logs, 1)[1]["seal"])]),
        }
        for name, (leaves, recorded) in cases.items():
            with self.subTest(name), self.assertRaises(ReplayError):
                replay(leaves, ISSUER, seal_network(recorded), sealers=[SEALER])
        replay(good, ISSUER, seal_network(hashes), sealers=[SEALER])

    def test_default_sealers_need_the_metadata_on_record(self):
        s = SCENARIOS["VALID.json"]
        logs = s["chain"]["registries"]["8453:" + ISSUER["registry"]]
        leaves = make_seals(logs, 2)
        net = seal_network([seal.seal_hash(e["seal"]) for e in leaves])
        meta = s["input"]["bundle"]["issuerMetadata"]
        replay(leaves, ISSUER, net, metadata=meta)
        with self.assertRaises(ReplayError):
            replay(leaves, ISSUER, net, metadata={**meta, "name": "Someone Else LLC"})
        with self.assertRaises(ReplayError):
            replay(leaves, ISSUER, net)


class LeafListOrder(unittest.TestCase):
    def test_the_published_order_is_the_leaf_order(self):
        logs = [{k: x for k, x in log.items() if k != "leafHash"} for log in load("seal.json")["logs"]]
        leaves = [seal.leaf_hash(x) for x in logs]
        self.assertEqual(merkle.root(leaves).hex(), load("seal.json")["seal"]["root"])
        self.assertNotEqual(merkle.root(list(reversed(leaves))).hex(), load("seal.json")["seal"]["root"])


if __name__ == "__main__":
    unittest.main()
