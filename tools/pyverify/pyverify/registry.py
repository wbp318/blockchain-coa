"""The registry's state rebuilt from its event logs (protocol 7.2 to 7.4, 8.5, Appendix A.1).

Every event's first indexed parameter is the issuerId; indexed parameters follow as topics, in
order, and the others are ABI-encoded in `data`. Events carry the stored values after the call,
and their side effects are implied (7.4): a Recorded or Reattested event for a record with
nonzero `supersedes` sets the target's status to Superseded with the event's signer and block
time; a Recorded event of kind Coa points fileIndex at the record; one with a nonzero batchRef
appends to batchIndex. A log is `{blockNumber, blockTimestamp, logIndex, topics, data}` with
topics and data as lowercase hex without a prefix, as in a seal proof (8.5)."""

from .canonical import ProtocolError
from .chain import KIND, ZERO, ZERO_ADDRESS, effective_status, empty_view_parts

TOPIC = {
    "IssuerRegistered": "c4fb92daead11d6f97f0278882b9559549a22b51ec87fb457a442c3201eb822e",
    "IssuerMetadataUpdated": "28863a212bba50880b59627e3a41cc57028fef438f77a3f70bc6ae7d6e8c6176",
    "IssuerAdminTransferStarted": "ff84036d4ffd5ca0dbc98956f77d9cb8fafe26845160901e476495c81b728930",
    "IssuerAdminTransferred": "24fee4549a570049dcde5a4fb8ef4e833fd029d9823b65869bcde02671e546e1",
    "SignerSet": "176175f838ef29621f7b3b157eb9e4e747eca2bfe6b8c3cb5cbe74ec34bd0f47",
    "SignerInvalidated": "2e7f6796a7a694cc81dc07a5a1fe9c7834c25629872daf68593072de8083f4e8",
    "Recorded": "900b79f1c853d38cfcdb72113bca33f420f977696713147d534837d557502547",
    "Reattested": "43eb7b9356f2b8219ae5fd3a8f5b98e128983faf7d3f661e591a3143e99b14fa",
    "Revoked": "dc86ddfd704c9f7a29f6f4cb56e6e924dc07155f8b6058dc167f434a8f7ba811",
}
EVENT = {v: k for k, v in TOPIC.items()}

# Event: (indexed topics after the signature, static data words, whether a string follows)
LAYOUT = {
    "IssuerRegistered": (("issuerId", "admin"), ("metadataHash",), True),
    "IssuerMetadataUpdated": (("issuerId",), ("metadataHash",), True),
    "IssuerAdminTransferStarted": (("issuerId", "newAdmin"), (), False),
    "IssuerAdminTransferred": (("issuerId", "previousAdmin", "newAdmin"), (), False),
    "SignerSet": (("issuerId", "signer"), ("validFrom", "validUntil"), False),
    "SignerInvalidated": (("issuerId", "signer"), ("invalidFrom",), False),
    "Recorded": (
        ("issuerId", "recordHash", "batchRef"),
        ("kind", "purpose", "fileHash", "supersedes", "signer"),
        False,
    ),
    "Reattested": (("issuerId", "recordHash"), ("signer",), False),
    "Revoked": (("issuerId", "recordHash"), ("reasonCode", "reasonHash", "by"), False),
}

# The Solidity type of each parameter, for strict decoding of its word.
TYPE = {
    "issuerId": "uint64",
    "admin": "address", "newAdmin": "address", "previousAdmin": "address", "signer": "address", "by": "address",
    "validFrom": "uint40", "validUntil": "uint40", "invalidFrom": "uint40",
    "kind": "uint8", "purpose": "uint8", "reasonCode": "uint8",
    "metadataHash": "bytes32", "recordHash": "bytes32", "batchRef": "bytes32", "fileHash": "bytes32",
    "supersedes": "bytes32", "reasonHash": "bytes32",
}
BITS = {"uint8": 8, "uint40": 40, "uint64": 64, "address": 160}


def _bad(message):
    raise ProtocolError("log.decode", message)


def _value(name, word):
    t = TYPE[name]
    if t == "bytes32":
        return word
    n = int(word, 16)
    if n >> BITS[t]:
        _bad(f"{name} does not fit {t}")
    return "0x" + word[24:] if t == "address" else n


def decode_log(log):
    """(event name, {parameter: value}) for a registry log; ProtocolError if it is not one."""
    topics, data = log["topics"], log["data"]
    name = EVENT.get(topics[0]) if topics else None
    if name is None:
        _bad(f"unknown event topic {topics[0] if topics else '(none)'}")
    indexed, static, has_string = LAYOUT[name]
    if len(topics) != 1 + len(indexed):
        _bad(f"{name} has {len(topics)} topics, expected {1 + len(indexed)}")
    if len(data) % 64:
        _bad(f"{name} data is not whole words")
    words = [data[i : i + 64] for i in range(0, len(data), 64)]
    fields = {k: _value(k, t) for k, t in zip(indexed, topics[1:])}
    if has_string:
        if len(words) < 3 or int(words[1], 16) != 64:
            _bad(f"{name} string is not where the ABI puts it")
        length = int(words[2], 16)
        body = words[3:]
        if len(body) != (length + 31) // 32:
            _bad(f"{name} string length does not match its data")
        raw = bytes.fromhex("".join(body))
        if any(raw[length:]):
            _bad(f"{name} string padding is not zero")
        try:
            fields["metadataURI"] = raw[:length].decode("utf-8")
        except UnicodeDecodeError:
            _bad(f"{name} string is not UTF-8")
        words = words[:1]
    elif len(words) != len(static):
        _bad(f"{name} has {len(words)} data words, expected {len(static)}")
    for k, w in zip(static, words):
        fields[k] = _value(k, w)
    return name, fields


class RegistryState:
    """The contract's storage, as 7.2 describes it, rebuilt one log at a time."""

    def __init__(self):
        self.issuers = {}
        self.signers = {}
        self.records = {}
        self.changes = {}
        self.reattests = {}
        self.file_index = {}
        self.batch_index = {}
        self.batch_issuers = {}
        self.recorded_logs = {}
        self._last = None

    def apply(self, log):
        position = (log["blockNumber"], log["logIndex"])
        if self._last is not None and position <= self._last:
            _bad(f"log at block {position[0]} index {position[1]} is out of order")
        self._last = position
        name, f = decode_log(log)
        iid, t = f["issuerId"], log["blockTimestamp"]
        if name != "IssuerRegistered" and iid not in self.issuers:
            _bad(f"{name} for issuer {iid}, which is not registered")
        if name == "IssuerRegistered":
            if iid in self.issuers:
                _bad(f"issuer {iid} registered twice")
            self.issuers[iid] = {
                "admin": f["admin"],
                "pendingAdmin": ZERO_ADDRESS,
                "registeredAt": t,
                "metadataHash": f["metadataHash"],
                "metadataURI": f["metadataURI"],
                "registeredBlock": log["blockNumber"],
            }
        elif name == "IssuerMetadataUpdated":
            self.issuers[iid].update(metadataHash=f["metadataHash"], metadataURI=f["metadataURI"])
        elif name == "IssuerAdminTransferStarted":
            self.issuers[iid]["pendingAdmin"] = f["newAdmin"]
        elif name == "IssuerAdminTransferred":
            self.issuers[iid].update(admin=f["newAdmin"], pendingAdmin=ZERO_ADDRESS)
        elif name == "SignerSet":
            old = self.signers.get((iid, f["signer"]), {"invalidFrom": 0})
            self.signers[(iid, f["signer"])] = {
                "validFrom": f["validFrom"],
                "validUntil": f["validUntil"],
                "invalidFrom": old["invalidFrom"],
            }
        elif name == "SignerInvalidated":
            key = (iid, f["signer"])
            if key not in self.signers:
                _bad(f"signer {f['signer']} invalidated before it was set")
            self.signers[key]["invalidFrom"] = f["invalidFrom"]
        elif name == "Recorded":
            key = (iid, f["recordHash"])
            if key in self.records:
                _bad(f"record {f['recordHash']} recorded twice")
            self.records[key] = {
                "batchRef": f["batchRef"],
                "fileHash": f["fileHash"],
                "supersedes": f["supersedes"],
                "recordedAt": t,
                "signer": f["signer"],
                "kind": f["kind"],
                "status": 1,
                "purpose": f["purpose"],
            }
            self.recorded_logs[key] = log
            if f["supersedes"] != ZERO:
                self._supersede(iid, f["supersedes"], f["recordHash"], t, f["signer"])
            if f["kind"] == KIND["Coa"]:
                self.file_index[(iid, f["fileHash"])] = f["recordHash"]
            if f["batchRef"] != ZERO:
                listed = self.batch_index.setdefault((iid, f["batchRef"]), [])
                if not listed:
                    self.batch_issuers.setdefault(f["batchRef"], []).append(iid)
                listed.append(f["recordHash"])
        elif name == "Reattested":
            rec = self._record(iid, f["recordHash"])
            self.reattests[(iid, f["recordHash"])] = {"signer": f["signer"], "at": t}
            if rec["supersedes"] != ZERO:
                self._supersede(iid, rec["supersedes"], f["recordHash"], t, f["signer"])
        elif name == "Revoked":
            self._record(iid, f["recordHash"])["status"] = 3
            self.changes[(iid, f["recordHash"])] = {
                "ref": f["reasonHash"],
                "at": t,
                "by": f["by"],
                "reasonCode": f["reasonCode"],
            }

    def _record(self, iid, h):
        if (iid, h) not in self.records:
            _bad(f"event for record {h}, which was never recorded")
        return self.records[(iid, h)]

    def _supersede(self, iid, target, successor, t, by):
        self._record(iid, target)["status"] = 2
        self.changes[(iid, target)] = {"ref": successor, "at": t, "by": by, "reasonCode": 0}


class LogReader:
    """A registry reader (chain.py) answering from the registry's logs.

    `finalized_timestamp` is the timestamp of the latest finalized block when known; with
    `all_final` every record counts as final, as when the logs come from seals, which cover
    finalized blocks only (8.5)."""

    def __init__(self, logs, finalized_timestamp=None, all_final=False):
        self.state = RegistryState()
        for log in logs:
            self.state.apply(log)
        self.finalized = finalized_timestamp
        self.all_final = all_final

    def _signer(self, iid):
        return lambda a: self.get_signer(iid, a)

    def get_record(self, issuer_id, record_hash):
        s = self.state
        rec = s.records.get((issuer_id, record_hash))
        if rec is None:
            return None
        change, reattest = empty_view_parts()
        view = {
            "record": dict(rec),
            "change": dict(s.changes.get((issuer_id, record_hash), change)),
            "reattest": dict(s.reattests.get((issuer_id, record_hash), reattest)),
        }
        view["effective"] = effective_status(view, self._signer(issuer_id))
        return view

    def get_signer(self, issuer_id, address):
        s = self.state.signers.get((issuer_id, address.lower()))
        return dict(s) if s else {"validFrom": 0, "validUntil": 0, "invalidFrom": 0}

    def get_issuer(self, issuer_id):
        i = self.state.issuers.get(issuer_id)
        return {k: v for k, v in i.items() if k != "registeredBlock"} if i else None

    def record_hash_by_file(self, issuer_id, file_hash):
        return self.state.file_index.get((issuer_id, file_hash), ZERO)

    def batch_records(self, issuer_id, batch_ref):
        return list(self.state.batch_index.get((issuer_id, batch_ref), []))

    def is_final(self, timestamp):
        if self.all_final:
            return True
        return self.finalized is not None and timestamp <= self.finalized
