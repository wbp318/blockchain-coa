"""The Ethereum seal (protocol 8.5): leaf hashes, roots, leaf lists, seal proofs, and the
chain of seals."""

import hashlib
from itertools import pairwise

from . import merkle
from .canonical import ProtocolError, check_profile, record_hash
from .chain import KIND, VOID, read_record, word_address, word_uint
from .registry import TOPIC
from .schema import LOG, SEAL, SchemaError


def leaf_hash(log):
    """SHA-256(uint64be(blockNumber) || uint64be(blockTimestamp) || uint32be(logIndex)
    || uint8(topicCount) || topics... || data), as bytes."""
    try:
        head = (
            log["blockNumber"].to_bytes(8, "big")
            + log["blockTimestamp"].to_bytes(8, "big")
            + log["logIndex"].to_bytes(4, "big")
            + len(log["topics"]).to_bytes(1, "big")
        )
    except OverflowError as e:
        raise ProtocolError("seal.log", f"a log field does not fit its width: {e}") from e
    body = b"".join(bytes.fromhex(t) for t in log["topics"]) + bytes.fromhex(log["data"])
    return hashlib.sha256(head + body).digest()


def root(logs):
    """The seal root over an ordered list of logs, as 64 hex characters."""
    return merkle.root([leaf_hash(x) for x in logs]).hex()


def seal_hash(seal):
    """A seal document's recordHash: SHA-256(JCS(seal))."""
    return record_hash(seal)


def check_shape(seal):
    try:
        check_profile(seal)
        SEAL.validate(seal, "seal")
    except (ProtocolError, SchemaError) as e:
        raise ProtocolError("seal.schema", str(e)) from e


def check_leaf_list(seal, logs):
    """Raise ProtocolError unless `logs` is exactly the leaf list `seal` commits to: one log per
    leaf, each the sealed issuer's, within the block range, in block and log-index order, and
    the Merkle root over them equal to `seal.root`."""
    check_shape(seal)
    if not isinstance(logs, list) or len(logs) != seal["count"]:
        raise ProtocolError("seal.leaves", f"{len(logs) if isinstance(logs, list) else 'no'} logs for a seal of {seal['count']}")
    issuer_topic = word_uint(seal["issuer"]["issuerId"])
    previous = None
    for i, log in enumerate(logs):
        try:
            check_profile(log)
            LOG.validate(log, f"logs[{i}]")
        except (ProtocolError, SchemaError) as e:
            raise ProtocolError("seal.leaves", str(e)) from e
        if len(log["topics"]) < 2 or log["topics"][1] != issuer_topic:
            raise ProtocolError("seal.leaves", f"logs[{i}] is not the sealed issuer's")
        if not seal["fromBlock"] <= log["blockNumber"] <= seal["toBlock"]:
            raise ProtocolError("seal.leaves", f"logs[{i}] is outside the seal's block range")
        position = (log["blockNumber"], log["logIndex"])
        if previous is not None and position <= previous:
            raise ProtocolError("seal.leaves", f"logs[{i}] is out of order")
        previous = position
    if root(logs) != seal["root"]:
        raise ProtocolError("seal.root", "the leaf list does not give the seal's root")


def recorded_log_matches(log, issuer_id, record_hash_, view):
    """8.5 step 3: `log` is this record's Recorded event, with the on-chain fields and time."""
    r = view["record"]
    topics = [TOPIC["Recorded"], word_uint(issuer_id), record_hash_, r["batchRef"]]
    data = word_uint(r["kind"]) + word_uint(r["purpose"]) + r["fileHash"] + r["supersedes"] + word_address(r["signer"])
    return log["topics"] == topics and log["data"] == data and log["blockTimestamp"] == r["recordedAt"]


def sealed_on_chain(reader, sealer_issuer_id, seal):
    """8.5 step 5: the seal's hash is recorded with kind Seal, and is not void, under the
    sealer. Returns the seal record's view, or None."""
    view = read_record(reader, sealer_issuer_id, seal_hash(seal))
    if view is None or view["record"]["kind"] != KIND["Seal"] or view["effective"] == VOID:
        return None
    return view


def check_chain(seals, registered_block):
    """The chain of seals from one sealer (8.5): the first starts at the block in which the
    issuer was registered and has no `prev`; each later one starts at the previous `toBlock + 1`
    and names the previous seal's hash. Seals must not overlap. Raises ProtocolError."""
    ordered = sorted(seals, key=lambda s: (s["fromBlock"], s["toBlock"]))
    for a, b in pairwise(ordered):
        if b["fromBlock"] <= a["toBlock"]:
            raise ProtocolError("seal.conflict", f"seals over blocks {a['fromBlock']}-{a['toBlock']} and {b['fromBlock']}-{b['toBlock']} overlap")
    if not ordered:
        raise ProtocolError("seal.chain", "no seals")
    first = ordered[0]
    if "prev" in first:
        raise ProtocolError("seal.chain", "the first seal names a previous seal that was not supplied")
    if first["fromBlock"] != registered_block:
        raise ProtocolError("seal.chain", f"the first seal starts at block {first['fromBlock']}, not at the issuer's registration in block {registered_block}")
    for a, b in pairwise(ordered):
        if b["fromBlock"] != a["toBlock"] + 1:
            raise ProtocolError("seal.chain", f"a gap between blocks {a['toBlock']} and {b['fromBlock']}")
        if b.get("prev") != seal_hash(a):
            raise ProtocolError("seal.chain", f"the seal from block {b['fromBlock']} does not name the seal before it")
    return ordered

