"""The core checks of protocol 6.7 for a COA bundle, first cut (plan P3.5).

Implemented: bundle and record shape (the members these checks use), record.hash,
record.issuer, file.hash, chain.exists, chain.fields, chain.status with the effective status
recomputed from raw fields (7.3). Not yet: the full 6.2 schema, extended checks, batch proofs,
seals, replay (plan P10.2)."""

import re

from .canonical import ProtocolError, check_profile, record_hash, sha256_hex
from .chain import EFFECTIVE, KIND, ChainError, Snapshot, effective_status

HASH = re.compile(r"^[0-9a-f]{64}$")
ZERO = "0" * 64
PURPOSE_CODE = {"compliance": 1, "rnd": 2, "retest": 3, "qa": 4, "regulatory": 5, "other": 255}

VERDICT_WORDS = {
    "VALID": "Authentic and current",
    "VALID_SUPERSEDED": "Authentic, replaced by a newer COA",
    "REVOKED": "Withdrawn by the lab",
    "INVALID": "Does not match the lab's record",
    "ERROR": "Could not check; try again",
}


def _check(checks, cid, ok, detail=""):
    checks.append({"id": cid, "outcome": "pass" if ok else "fail", "detail": detail})
    return ok


def verify_bundle(bundle, trusted_issuer, endpoints, file_bytes=None):
    """Return {verdict, checks, status?}. `trusted_issuer` is {chainId, registry, issuerId}."""
    checks = []

    def invalid():
        return {"verdict": "INVALID", "checks": checks}

    try:
        check_profile(bundle)
    except ProtocolError as e:
        _check(checks, "bundle.schema", False, str(e))
        return invalid()
    if not (
        isinstance(bundle, dict)
        and bundle.get("type") == "coa-bundle"
        and bundle.get("v") == 1
        and isinstance(bundle.get("record"), dict)
        and HASH.match(str(bundle.get("recordHash", "")))
    ):
        _check(checks, "bundle.schema", False, "not a coa-bundle")
        return invalid()
    _check(checks, "bundle.schema", True)

    record = bundle["record"]
    shape_ok = (
        record.get("type") == "coa"
        and record.get("v") == 1
        and isinstance(record.get("issuer"), dict)
        and isinstance(record.get("file"), dict)
        and HASH.match(str(record["file"].get("sha256", "")))
        and isinstance(record.get("report"), dict)
        and record["report"].get("purpose") in PURPOSE_CODE
    )
    if not _check(checks, "record.schema", bool(shape_ok), "" if shape_ok else "missing or malformed members"):
        return invalid()

    computed = record_hash(record)
    _check(checks, "record.hash", computed == bundle["recordHash"], f"computed {computed}")

    issuer = record["issuer"]
    same_issuer = (
        issuer.get("chainId") == trusted_issuer["chainId"]
        and str(issuer.get("registry", "")).lower() == trusted_issuer["registry"].lower()
        and issuer.get("issuerId") == trusted_issuer["issuerId"]
    )
    _check(checks, "record.issuer", same_issuer)

    if file_bytes is not None:
        _check(checks, "file.hash", sha256_hex(file_bytes) == record["file"]["sha256"])

    try:
        snap = Snapshot(endpoints, trusted_issuer["registry"])
        view = snap.get_record(trusted_issuer["issuerId"], computed)
        if view is not None:
            signers = {}

            def signer_of(addr):
                if addr not in signers:
                    signers[addr] = snap.get_signer(trusted_issuer["issuerId"], addr)
                return signers[addr]

            recomputed = effective_status(view, signer_of)
            if recomputed != view["effective"]:
                return {
                    "verdict": "ERROR",
                    "checks": checks,
                    "error": f"the chain reports effective status {view['effective']}, its raw fields give {recomputed}",
                }
    except ChainError as e:
        return {"verdict": "ERROR", "checks": checks, "error": str(e)}

    if view is None:
        exists_ok, detail = False, "not found"
    elif view["record"]["kind"] != KIND["Coa"]:
        exists_ok, detail = False, f"wrong kind {view['record']['kind']}"
    elif view["effective"] == 4:
        exists_ok, detail = False, "the record is void"
    else:
        exists_ok, detail = True, ""
    _check(checks, "chain.exists", exists_ok, detail)

    status = None
    if exists_ok:
        r = view["record"]
        sup = record["report"].get("supersedes")
        expected = (record["file"]["sha256"], PURPOSE_CODE[record["report"]["purpose"]], sup["recordHash"] if sup else ZERO)
        actual = (r["fileHash"], r["purpose"], r["supersedes"])
        _check(checks, "chain.fields", expected == actual, f"on-chain {actual}")
        status = {"effective": EFFECTIVE[view["effective"]], "recordedAt": r["recordedAt"]}
        if view["effective"] == 2:
            status["successor"] = view["change"]["ref"]
        if view["effective"] == 3:
            status["reasonCode"] = view["change"]["reasonCode"]
        checks.append({"id": "chain.status", "outcome": "pass", "detail": status["effective"]})

    if any(c["outcome"] == "fail" for c in checks) or status is None:
        return invalid()
    verdict = {2: "VALID_SUPERSEDED", 3: "REVOKED"}.get(view["effective"], "VALID")
    return {"verdict": verdict, "checks": checks, "status": status, "recordHash": computed}
