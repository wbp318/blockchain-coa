"""Registry reads (protocol 6.7 "Chain reads", 7.2, 7.3, Appendix A).

A registry reader answers the questions verification asks of one registry on one chain:

    get_record(issuer_id, record_hash)      the getRecord view below, or None if no record
    get_signer(issuer_id, address)          {validFrom, validUntil, invalidFrom}
    get_issuer(issuer_id)                   {admin, pendingAdmin, registeredAt, metadataHash, metadataURI}, or None
    record_hash_by_file(issuer_id, file)    the fileIndex entry, or 64 zeros
    batch_records(issuer_id, batch_ref)     the batchIndex list
    is_final(timestamp)                     whether a record made at that time is final (6.7 chain.finality)

`Snapshot` answers over JSON-RPC; registry.LogReader answers from event logs (7.4, 8.5), so
verification runs the same against either. A `Network` hands out the reader for a
(chainId, registry) pair. No Keccak: selectors and topics are the constants of Appendix A."""

import json
import time
import urllib.request

SELECTOR = {
    "getRecord": "2abb9a56",
    "getSigner": "e0e84c06",
    "getIssuer": "56cafdcc",
    "recordHashByFile": "2133cbfd",
    "batchRecordCount": "03486b2d",
    "batchRecords": "bb3dc8ff",
}

# Effective status (7.2): None, Active, Superseded, Revoked, Void.
EFFECTIVE = {0: "none", 1: "active", 2: "superseded", 3: "revoked", 4: "void"}
KIND = {"None": 0, "Intake": 1, "Coa": 2, "EvidenceRoot": 3, "Statement": 4, "Seal": 5}
STATUS_ACTIVE = 1
VOID = 4
ZERO = "0" * 64
ZERO_ADDRESS = "0x" + "0" * 40


class ChainError(Exception):
    """The chain could not be read, or endpoints disagree: the verdict is ERROR."""


def word_uint(n):
    return format(n, "064x")


def word_bytes32(hex64):
    if len(hex64) != 64:
        raise ValueError("bytes32 is 64 hex characters")
    return hex64.lower()


def word_address(addr):
    return addr.lower().removeprefix("0x").rjust(64, "0")


def empty_view_parts():
    return (
        {"ref": ZERO, "at": 0, "by": ZERO_ADDRESS, "reasonCode": 0},
        {"signer": ZERO_ADDRESS, "at": 0},
    )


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


def read_record(reader, issuer_id, record_hash):
    """getRecord with the effective status recomputed from the raw fields and the signers'
    state (7.3). A disagreement is a ChainError, so the verdict is ERROR (6.7, "Chain reads")."""
    view = reader.get_record(issuer_id, record_hash)
    if view is None:
        return None
    signers = {}

    def signer_of(a):
        if a not in signers:
            signers[a] = reader.get_signer(issuer_id, a)
        return signers[a]

    mine = effective_status(view, signer_of)
    if mine != view["effective"]:
        raise ChainError(f"the chain reports effective status {view['effective']} for {record_hash}, its raw fields give {mine}")
    return view


# --- JSON-RPC ----------------------------------------------------------------------------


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


class RpcChain:
    """One chain read through two or more endpoints: the latest block number from the first,
    every read at that block on all of them, and the answers must agree (6.7)."""

    def __init__(self, endpoints, wait=10.0, retry_every=1.0):
        if not endpoints:
            raise ChainError("no RPC endpoint")
        self.endpoints = endpoints
        self.wait = wait
        self.retry_every = retry_every
        self.block = endpoints[0].call("eth_blockNumber", [])
        self._finalized = None

    def _at_block(self, endpoint, method, params):
        deadline = time.monotonic() + self.wait
        while True:
            try:
                return endpoint.call(method, params)
            except ChainError:
                # If the endpoint has not reached the block yet, wait briefly and retry.
                behind = int(endpoint.call("eth_blockNumber", []), 16) < int(self.block, 16)
                if not behind or time.monotonic() >= deadline:
                    raise
                time.sleep(self.retry_every)

    def eth_call(self, registry, data):
        params = [{"to": registry, "data": "0x" + data}, self.block]
        answers = [self._at_block(e, "eth_call", params) for e in self.endpoints]
        if any(a != answers[0] for a in answers):
            raise ChainError(f"endpoints disagree at block {int(self.block, 16)}")
        raw = answers[0].removeprefix("0x")
        if len(raw) % 64:
            raise ChainError("return data is not whole words")
        return [raw[i : i + 64] for i in range(0, len(raw), 64)]

    def finalized_timestamp(self):
        """The latest finalized block's timestamp; the earliest any endpoint reports."""
        if self._finalized is None:
            stamps = []
            for e in self.endpoints:
                block = self._at_block(e, "eth_getBlockByNumber", ["finalized", False])
                if not block:
                    raise ChainError(f"{e.url}: no finalized block")
                stamps.append(int(block["timestamp"], 16))
            self._finalized = min(stamps)
        return self._finalized


class Snapshot:
    """One registry on an RpcChain: the reader interface above over JSON-RPC."""

    def __init__(self, chain, registry):
        if isinstance(chain, list):  # a list of endpoints, as in the first cut
            chain = RpcChain(chain)
        self.chain = chain
        self.registry = registry.lower()

    def _call(self, name, *words):
        return self.chain.eth_call(self.registry, SELECTOR[name] + "".join(words))

    def get_record(self, issuer_id, record_hash):
        """The 15 words of getRecord (Appendix A.3), decoded; None if there is no record."""
        w = self._call("getRecord", word_uint(issuer_id), word_bytes32(record_hash))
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
        w = self._call("getSigner", word_uint(issuer_id), word_address(address))
        if len(w) != 3:
            raise ChainError(f"getSigner returned {len(w)} words, expected 3")
        return {"validFrom": int(w[0], 16), "validUntil": int(w[1], 16), "invalidFrom": int(w[2], 16)}

    def get_issuer(self, issuer_id):
        """getIssuer returns one dynamic tuple: its offset, then admin, pendingAdmin,
        registeredAt, metadataHash, and the string's offset within the tuple."""
        w = self._call("getIssuer", word_uint(issuer_id))
        try:
            base = int(w[0], 16) // 32
            t = w[base : base + 5]
            s = base + int(t[4], 16) // 32
            length = int(w[s], 16)
            uri = bytes.fromhex("".join(w[s + 1 : s + 1 + (length + 31) // 32]))[:length].decode("utf-8")
        except (IndexError, ValueError) as e:
            raise ChainError(f"getIssuer returned malformed data: {e}") from e
        admin = "0x" + t[0][24:]
        if admin == ZERO_ADDRESS:
            return None
        return {
            "admin": admin,
            "pendingAdmin": "0x" + t[1][24:],
            "registeredAt": int(t[2], 16),
            "metadataHash": t[3],
            "metadataURI": uri,
        }

    def record_hash_by_file(self, issuer_id, file_hash):
        w = self._call("recordHashByFile", word_uint(issuer_id), word_bytes32(file_hash))
        if len(w) != 1:
            raise ChainError(f"recordHashByFile returned {len(w)} words, expected 1")
        return w[0]

    def batch_records(self, issuer_id, batch_ref, page=200):
        w = self._call("batchRecordCount", word_uint(issuer_id), word_bytes32(batch_ref))
        total = int(w[0], 16)
        out = []
        while len(out) < total:
            w = self._call("batchRecords", word_uint(issuer_id), word_bytes32(batch_ref), word_uint(len(out)), word_uint(page))
            n = int(w[1], 16)
            if n == 0:
                raise ChainError("batchRecords returned fewer records than batchRecordCount")
            out.extend(w[2 : 2 + n])
        return out

    def is_final(self, timestamp):
        return timestamp <= self.chain.finalized_timestamp()


class Network:
    """The registries verification may read, by (chainId, registry address)."""

    def __init__(self, readers=None, fallback=None):
        self._readers = {(int(c), a.lower()): r for (c, a), r in (readers or {}).items()}
        self._fallback = fallback

    def registry(self, chain_id, address):
        key = (int(chain_id), address.lower())
        if key not in self._readers:
            if self._fallback is None:
                raise ChainError(f"no endpoint for registry {address} on chain {chain_id}")
            self._readers[key] = self._fallback(*key)
        return self._readers[key]


def rpc_network(endpoints_by_chain, wait=10.0):
    """A Network over JSON-RPC: {chainId: [url, ...]}."""
    chains = {}

    def make(chain_id, address):
        if chain_id not in endpoints_by_chain:
            raise ChainError(f"no RPC endpoint for chain {chain_id}")
        if chain_id not in chains:
            chains[chain_id] = RpcChain([Endpoint(u) for u in endpoints_by_chain[chain_id]], wait=wait)
        return Snapshot(chains[chain_id], address)

    return Network(fallback=make)
