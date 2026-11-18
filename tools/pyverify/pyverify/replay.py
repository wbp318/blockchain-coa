"""Replay: verifying without the records chain (protocol 8.5).

Given an issuer's seals and their published leaf lists, each list is checked against its seal's
root, the seals against the chain of seals and against the seal chain (each recorded with kind
Seal, and not void, under an accepted sealer), and the logs are replayed in order to rebuild the
issuer's state exactly as the contract would hold it. Verification then proceeds as in 6.7 with
the rebuilt state in place of chain reads.

A leaf list is {"seal": <seal document>, "logs": [<log>, ...]}, the logs in leaf order."""

from .canonical import ProtocolError, record_hash
from .chain import ChainError, Network
from .registry import TOPIC, LogReader
from .seal import check_chain, check_leaf_list, seal_hash, sealed_on_chain
from .verify import issuer_ref, verify_bundle


class ReplayError(Exception):
    """The seals do not establish the issuer's state: replay cannot proceed (ERROR)."""


class Replay:
    def __init__(self, issuer, reader, seals):
        self.issuer = issuer
        self.reader = reader
        self.seals = seals  # [{hash, fromBlock, toBlock, count, sealer, sealedAt}]

    def network(self, seal_network=None):
        """A Network answering the records registry from the rebuilt state and everything
        else, such as the seal chain, from `seal_network`."""
        key = (self.issuer["chainId"], self.issuer["registry"])
        fallback = (lambda c, a: seal_network.registry(c, a)) if seal_network is not None else None
        return Network({key: self.reader}, fallback=fallback)


def _default_sealers(reader, issuer, metadata):
    """The registries with role seal in the issuer's metadata, once its hash matches the
    metadataHash the replay rebuilt (8.5, step 5)."""
    state = reader.get_issuer(issuer["issuerId"])
    if metadata is None or state is None or record_hash(metadata) != state["metadataHash"]:
        raise ReplayError("no accepted sealer: give the sealers, or the issuer metadata whose hash is on record")
    return [issuer_ref(r) for r in metadata["registries"] if r["role"] == "seal"]


def replay(leaf_lists, issuer, seal_network, sealers=None, metadata=None):
    """Check the seals and rebuild the issuer's state. Raises ReplayError."""
    issuer = issuer_ref(issuer)
    try:
        for i, entry in enumerate(leaf_lists):
            check_leaf_list(entry["seal"], entry["logs"])
            if issuer_ref(entry["seal"]["issuer"]) != issuer:
                raise ProtocolError("seal.issuer", f"leaf list {i} seals another issuer's logs")
        by_seal = {seal_hash(e["seal"]): e for e in leaf_lists}
        if len(by_seal) != len(leaf_lists):
            raise ProtocolError("seal.chain", "the same seal is given twice")
        ordered = sorted(leaf_lists, key=lambda e: e["seal"]["fromBlock"])
        first_log = ordered[0]["logs"][0] if ordered else None
        if first_log is None or first_log["topics"][0] != TOPIC["IssuerRegistered"]:
            raise ProtocolError("seal.chain", "the first sealed log is not the issuer's registration")
        check_chain([e["seal"] for e in ordered], first_log["blockNumber"])
        reader = LogReader([log for e in ordered for log in e["logs"]], all_final=True)
    except ProtocolError as e:
        raise ReplayError(str(e)) from e

    accepted = [issuer_ref(s) for s in sealers] if sealers else _default_sealers(reader, issuer, metadata)
    seals = []
    for e in ordered:
        s, found = e["seal"], None
        for sealer in accepted:
            try:
                view = sealed_on_chain(seal_network.registry(sealer["chainId"], sealer["registry"]), sealer["issuerId"], s)
            except ChainError as err:
                raise ReplayError(f"could not read the seal chain: {err}") from err
            if view is not None:
                found = (sealer, view)
                break
        if found is None:
            raise ReplayError(f"the seal over blocks {s['fromBlock']}-{s['toBlock']} is not recorded under an accepted sealer")
        seals.append({
            "hash": seal_hash(s),
            "fromBlock": s["fromBlock"],
            "toBlock": s["toBlock"],
            "count": s["count"],
            "sealer": found[0],
            "sealedAt": found[1]["record"]["recordedAt"],
        })
    return Replay(issuer, reader, seals)


def verify_replayed(bundle, rep, now, seal_network=None, trust=None, **kw):
    """6.7 for a bundle against a replayed state. The trust configuration's issuer is the
    replayed one; `kw` passes through to verify_bundle (link, file, evidence, fetch)."""
    trust = {**(trust or {}), "issuer": rep.issuer}
    result = verify_bundle(bundle, trust, rep.network(seal_network), now, **kw)
    result["replay"] = {"seals": rep.seals}
    return result
