"""Registry reads over JSON-RPC (protocol 6.7 "Chain reads", Appendix A). No Keccak: the
selectors are constants from Appendix A.2, and return data is decoded by the layouts in A.3."""

import json
import urllib.request

SELECTOR = {
    "getRecord": "2abb9a56",
    "getSigner": "e0e84c06",
    "getIssuer": "56cafdcc",
    "recordHashByFile": "2133cbfd",
}

# Effective status (7.2): None, Active, Superseded, Revoked, Void.
EFFECTIVE = {0: "none", 1: "active", 2: "superseded", 3: "revoked", 4: "void"}
KIND = {"None": 0, "Intake": 1, "Coa": 2, "EvidenceRoot": 3, "Statement": 4, "Seal": 5}
STATUS_ACTIVE = 1
ZERO_ADDRESS = "0x" + "0" * 40


class ChainError(Exception):
    """The chain could not be read, or endpoints disagree: the verdict is ERROR."""


def _word_uint(n):
    return format(n, "064x")


def _word_bytes32(hex64):
    if len(hex64) != 64:
        raise ValueError("bytes32 is 64 hex characters")
    return hex64.lower()


def _word_address(addr):
    return addr.lower().removeprefix("0x").rjust(64, "0")


class Endpoint:
    def __init__(self, url, timeout=15):
        self.url = url
        self.timeout = timeout
        self._id = 0

    def call(self, method, params):
        self._id += 1
        body = json.dumps({"jsonrpc": "2.0", "id": self._id, "method": method, "params": params}).encode()
        req = urllib.request.Request(self.url, data=body, headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                reply = json.loads(r.read())
        except Exception as e:  # network errors of every kind
            raise ChainError(f"{self.url}: {e}") from e
        if "error" in reply:
            raise ChainError(f"{self.url}: {reply['error']}")
        return reply["result"]


class Snapshot:
    """Every read at one block, on every endpoint; the answers must agree (6.7)."""

    def __init__(self, endpoints, registry):
        if not endpoints:
            raise ChainError("no RPC endpoint")
        self.endpoints = endpoints
        self.registry = registry.lower()
        self.block = endpoints[0].call("eth_blockNumber", [])

    def _eth_call(self, data):
        answers = [
            e.call("eth_call", [{"to": self.registry, "data": "0x" + data}, self.block]) for e in self.endpoints
        ]
        if any(a != answers[0] for a in answers):
            raise ChainError(f"endpoints disagree at block {int(self.block, 16)}")
        raw = answers[0].removeprefix("0x")
        return [raw[i : i + 64] for i in range(0, len(raw), 64)]

    def get_record(self, issuer_id, record_hash):
        """The 15 words of getRecord (Appendix A.3), decoded; None if there is no record."""
        w = self._eth_call(SELECTOR["getRecord"] + _word_uint(issuer_id) + _word_bytes32(record_hash))
        if len(w) != 15:
            raise ChainError(f"getRecord returned {len(w)} words, expected 15")
        u = lambda i: int(w[i], 16)  # noqa: E731
        a = lambda i: "0x" + w[i][24:]  # noqa: E731
        if u(5) == 0:
            return None
        return {
            "record": {
                "batchRef": w[0],
                "fileHash": w[1],
                "supersedes": w[2],
                "recordedAt": u(3),
                "signer": a(4),
                "kind": u(5),
                "status": u(6),
                "purpose": u(7),
            },
            "change": {"ref": w[8], "at": u(9), "by": a(10), "reasonCode": u(11)},
            "reattest": {"signer": a(12), "at": u(13)},
            "effective": u(14),
        }

    def get_signer(self, issuer_id, address):
        w = self._eth_call(SELECTOR["getSigner"] + _word_uint(issuer_id) + _word_address(address))
        if len(w) != 3:
            raise ChainError(f"getSigner returned {len(w)} words, expected 3")
        return {"validFrom": int(w[0], 16), "validUntil": int(w[1], 16), "invalidFrom": int(w[2], 16)}


def is_void_action(signer_state, at):
    """7.3: an action at time t is void when its signer was invalidated from t or earlier."""
    inv = signer_state["invalidFrom"]
    return inv != 0 and at >= inv


def effective_status(view, signer_of):
    """7.3, by the first rule that applies. `signer_of(address)` gives that signer's state."""
    rec, change, re = view["record"], view["change"], view["reattest"]
    if rec["kind"] == 0:
        return 0
    created_void = is_void_action(signer_of(rec["signer"]), rec["recordedAt"])
    reattest_counts = re["signer"] != ZERO_ADDRESS and not is_void_action(signer_of(re["signer"]), re["at"])
    if created_void and not reattest_counts:
        return 4
    if rec["status"] == STATUS_ACTIVE:
        return 1
    if is_void_action(signer_of(change["by"]), change["at"]):
        return 1
    return rec["status"]
