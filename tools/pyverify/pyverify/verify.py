"""The verification algorithm of protocol 6.7: bundle, link, and file-only modes.

    verify_bundle(bundle, trust, network, now, link=..., file=..., evidence=..., fetch=...)
    verify_file(file_bytes, trust, network, now)

`trust` is the trust configuration:
    issuer             {chainId, registry, issuerId} on the records chain; absent to resolve it
                       from the link's domain (6.5)
    resolvedFromDomain whether the issuer was resolved from a domain rather than pinned
    sealers            accepted sealers [{chainId, registry, issuerId}]; default: the registries
                       with role "seal" in the issuer's metadata (8.5)
    authorities        accepted batch authorities [{chainId, registry, issuerId, metadata?}];
                       default: the record's own issuer (6.3)
    registries         further records registries to search in file-only mode
    baseUrl            the verification host, when there is no link
    limits             thresholds overriding DEFAULTS
`network` hands out registry readers (chain.py); `now` is the verifier's clock in seconds;
`fetch(url) -> bytes` fetches a document over HTTPS and raises FetchError when unreachable.

The result lists every check in order with its outcome (pass, fail, warn, skip), a detail, and
the values compared; `recordHash` once the chain has been asked about a record; `status` and
`history` where there are some; `error` with an ERROR verdict."""

import urllib.parse
import urllib.request

from . import consistency, merkle, schema
from .canonical import ProtocolError, canonicalize, check_profile, parse_json_bytes, record_hash, sha256_hex
from .chain import EFFECTIVE, KIND, VOID, ZERO, ChainError, read_record
from .ids import normalize_id26
from .schema import PURPOSE_CODE, SchemaError, timestamp_seconds
from .seal import leaf_hash, recorded_log_matches, sealed_on_chain, seal_hash

VERDICT_WORDS = {
    "VALID": "Authentic and current",
    "VALID_SUPERSEDED": "Authentic, replaced by a newer COA",
    "REVOKED": "Withdrawn by the lab",
    "PENDING": "Not verified yet: the lab reports this COA is being recorded",
    "INVALID": "Does not match the lab's record",
    "NOT_FOUND": "No record of this file",
    "ERROR": "Could not check; try again",
}

# Revocation reason codes (7.2), named as the status reports them.
REASONS = {
    1: "issued-in-error",
    2: "sample-or-data-invalid",
    3: "regulator-directed",
    4: "duplicate",
    5: "key-compromise-cleanup",
    255: "other",
}

DEFAULTS = {
    "earlyRecording": 300,  # time.issue: recordedAt may precede issuedAt by 5 minutes
    "clockSkew": 300,  # PENDING: a record may be issued up to 5 minutes ahead of the clock
    "lateRecording": 86400,  # time.issue: the late-recording threshold
    "lateIntake": 14400,  # intake.timing, and time.issue for an intake
    "pendingWindow": 86400,  # PENDING: report.issuedAt within the last 24 hours
    "sealAge": 172800,  # seal.inclusion: warn when older than 48 hours with no seal proof
    "supersedesHops": 8,  # file-only mode: how far back past void records to follow supersedes
}

CORE = {
    "bundle.schema",
    "record.schema",
    "record.hash",
    "record.id",
    "record.issuer",
    "file.hash",
    "chain.exists",
    "chain.fields",
    "chain.status",
}

# PENDING needs none of these to have failed (6.7).
OFF_CHAIN = {"record.hash", "record.id", "record.issuer", "file.hash", "issuer.binding"}


class FetchError(Exception):
    """A document could not be fetched: the host is unreachable or refused."""


def fetch_https(url, timeout=15):
    """Fetch a document over HTTPS (http only for localhost, for development)."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" and parts.hostname not in ("localhost", "127.0.0.1"):
        raise FetchError(f"{url}: not HTTPS")
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"accept": "application/json"}), timeout=timeout) as r:
            return r.read()
    except Exception as e:
        raise FetchError(f"{url}: {e}") from e


# --- Batch proofs (6.3) through batchref, written separately ------------------------------

_proof_cache = {}


def default_batch_verify(public_key, tracking, sigma):
    """BLS verification of a batch proof (pyverify.batchref), memoized: it is deterministic and
    slow in pure Python."""
    key = (public_key, canonicalize(tracking), sigma)
    if key not in _proof_cache:
        from . import batchref

        _proof_cache[key] = bool(batchref.verify_proof(public_key, tracking, sigma))
    return _proof_cache[key]


def batch_ref_of(sigma):
    from . import batchref

    return batchref.batch_ref(bytes.fromhex(sigma))


def issuer_ref(x):
    """{chainId, registry, issuerId} with the address in lowercase, from a trust entry or a
    metadata `registries` entry."""
    return {"chainId": x["chainId"], "registry": (x.get("registry") or x.get("address")).lower(), "issuerId": x["issuerId"]}


def _key(ref):
    return (ref["chainId"], ref["registry"], ref["issuerId"])


def registry_link_hash(issuer, linked):
    """The hash of the registry link (6.5) that `issuer`'s registry records, as a Statement, to
    name `linked` as another registry of the same lab."""
    return record_hash({"type": "registry-link", "v": 1, "issuer": issuer_ref(issuer), "linked": issuer_ref(linked)})


class _Run:
    def __init__(self, trust, network, now, fetch=None, evidence=(), batch_verify=None, production=False):
        self.trust = trust
        self.issuer = issuer_ref(trust["issuer"]) if trust.get("issuer") else None
        self.resolved = bool(trust.get("resolvedFromDomain"))
        self.limits = {**DEFAULTS, **trust.get("limits", {})}
        self.network = network
        self.now = now
        self.fetch = fetch
        self.evidence = list(evidence or [])
        self.batch_verify = batch_verify or default_batch_verify
        self.production = production
        self.checks = []
        self.result = {}
        self.bundle = None
        self.base_url = trust.get("baseUrl")
        self._document = None
        self._own_metadata = None
        self._binding = None
        self._lab = None
        # The registry the record is in: the trusted issuer's, or a linked one (6.5).
        self.at = self.issuer

    # --- plumbing ---

    def add(self, cid, outcome, detail="", values=None):
        c = {"id": cid, "outcome": outcome}
        if detail:
            c["detail"] = detail
        if values:
            c["values"] = values
        self.checks.append(c)
        return outcome

    def finish(self, verdict, **extra):
        return {"verdict": verdict, "checks": self.checks, **self.result, **extra}

    def reader(self):
        """The trusted issuer's registry."""
        return self.network.registry(self.issuer["chainId"], self.issuer["registry"])

    def at_reader(self):
        """The registry the record is in."""
        return self.network.registry(self.at["chainId"], self.at["registry"])

    def is_linked(self, ref):
        """Whether registry `ref` is another of the trusted issuer's own (6.5): it holds the
        registry link naming the trusted issuer, as a Statement that is not void or revoked."""
        reader = self.network.registry(ref["chainId"], ref["registry"])
        v = read_record(reader, ref["issuerId"], registry_link_hash(ref, self.issuer))
        return v is not None and v["record"]["kind"] == KIND["Statement"] and v["effective"] == 1

    def lab_registries(self):
        """The lab's registries for this record: its own first, then the others its verified
        metadata lists as records registries that are the trusted issuer's or linked to it."""
        if self._lab is None:
            out = [self.at]
            meta = self.own_metadata()
            for r in (meta or {}).get("registries", []):
                ref = issuer_ref(r)
                if r["role"] != "records" or any(_key(o) == _key(ref) for o in out):
                    continue
                if _key(ref) == _key(self.issuer) or self.is_linked(ref):
                    out.append(ref)
            self._lab = out
        return self._lab

    def find_record(self, h):
        """A record of the lab's: in the record's own registry, else in another of the lab's."""
        own = read_record(self.at_reader(), self.at["issuerId"], h)
        if own is not None:
            return own, self.at
        for ref in self.lab_registries()[1:]:
            v = read_record(self.network.registry(ref["chainId"], ref["registry"]), ref["issuerId"], h)
            if v is not None:
                return v, ref
        return None, None

    def extended(self, cid, fn):
        try:
            outcome, detail, values = fn()
        except ChainError as e:
            outcome, detail, values = "warn", f"could not read the chain: {e}", None
        self.add(cid, outcome, detail, values)

    # --- issuer metadata and the binding check (6.5) ---

    def document(self):
        """The issuer metadata document fetched from the verification host, parsed strictly:
        (document or None, reason, reachable)."""
        if self._document is None:
            base = self.base_url or (self.bundle or {}).get("issuerMetadata", {}).get("verifyBaseUrl")
            if not base:
                self._document = (None, "no verification host to fetch the issuer document from", False)
            elif self.fetch is None:
                self._document = (None, "fetching is turned off", False)
            else:
                url = base + "/.well-known/coa-issuer.json"
                try:
                    raw = self.fetch(url)
                except FetchError as e:
                    self._document = (None, f"unreachable: {e}", False)
                else:
                    try:
                        doc = parse_json_bytes(raw)
                        schema.ISSUER_METADATA.validate(doc, "issuer")
                        self._document = (doc, url, True)
                    except (ProtocolError, SchemaError) as e:
                        self._document = (None, f"the document at {url} is malformed: {e}", True)
        return self._document

    def own_metadata(self):
        """For the record's own issuer: the bundle's issuerMetadata or the fetched document,
        whichever hashes to the on-chain metadataHash (6.7 batch.proof, 8.5)."""
        if self._own_metadata is None:
            state = self.reader().get_issuer(self.issuer["issuerId"])
            found = None
            if state is not None:
                candidates = [(self.bundle or {}).get("issuerMetadata")]
                if not candidates[0] or record_hash(candidates[0]) != state["metadataHash"]:
                    if self.binding()[0] == "pass":
                        candidates.append(self.document()[0])
                found = next((c for c in candidates if c and record_hash(c) == state["metadataHash"]), None)
            self._own_metadata = (found,)
        return self._own_metadata[0]

    def binding(self):
        """The 6.5 binding check: (pass | fail | unreachable, detail)."""
        if self._binding is None:
            self._binding = self._binding_check()
        return self._binding

    def _binding_check(self):
        try:
            state = self.reader().get_issuer(self.issuer["issuerId"])
        except ChainError as e:
            return "unreachable", f"could not read the issuer: {e}"
        if state is None:
            return "fail", "the issuer is not registered"
        doc, why, reachable = self.document()
        if doc is None:
            return ("fail" if reachable else "unreachable"), why
        fetched_from = urllib.parse.urlsplit(why)
        if record_hash(doc) != state["metadataHash"]:
            return "fail", "the document's hash is not the on-chain metadataHash"
        listed = any(
            r["role"] == "records" and _key(issuer_ref(r)) == _key(self.issuer) for r in doc["registries"]
        )
        if not listed:
            return "fail", "the document does not list this chain, registry, and issuerId"
        base = urllib.parse.urlsplit(doc["verifyBaseUrl"])
        if (base.hostname, base.port) != (fetched_from.hostname, fetched_from.port):
            return "fail", f"verifyBaseUrl's host is not {fetched_from.hostname}, where the document was fetched"
        host, domain = base.hostname, doc["domain"]
        if not (host == domain or host.endswith("." + domain)):
            return "fail", f"{host} is not {domain} or a host under it"
        if self.production and base.scheme != "https":
            return "fail", "a production verifier refuses an http verifyBaseUrl"
        return "pass", f"{doc['domain']}"

    def resolve_issuer(self, record):
        """Resolve the records-chain issuer from the verification host's issuer document."""
        doc, why, _ = self.document()
        if doc is None:
            raise FetchError(f"could not resolve the issuer from the domain: {why}")
        records = [issuer_ref(r) for r in doc["registries"] if r["role"] == "records" and "toBlock" not in r]
        if not records:
            raise FetchError("the issuer document lists no current records registry")
        self.issuer = records[0]
        self.at = self.issuer
        self.resolved = True

    # --- bundles ---

    def run_bundle(self, bundle, link=None, file_bytes=None):
        if link:
            self.base_url = link.get("baseUrl") or self.base_url
        try:
            if not isinstance(bundle, dict):
                raise SchemaError("bundle", "not an object")
            check_profile({k: v for k, v in bundle.items() if k != "record"})
            kind = KIND["Intake"] if bundle.get("type") == "intake-bundle" else KIND["Coa"]
            (schema.INTAKE_BUNDLE if kind == KIND["Intake"] else schema.COA_BUNDLE).validate(bundle, "bundle")
        except (ProtocolError, SchemaError) as e:
            self.add("bundle.schema", "fail", str(e))
            return self.finish("INVALID")
        self.add("bundle.schema", "pass")
        self.bundle = bundle
        self.kind = kind
        record = bundle["record"]
        try:
            check_profile(record)
            (schema.COA_RECORD if kind == KIND["Coa"] else schema.INTAKE_RECORD).validate(record, "record")
        except (ProtocolError, SchemaError) as e:
            self.add("record.schema", "fail", str(e))
            return self.finish("INVALID")
        self.add("record.schema", "pass")
        self.record = record

        computed = record_hash(record)
        self.computed = computed
        same = computed == bundle["recordHash"]
        self.add("record.hash", "pass" if same else "fail", "" if same else "the record does not hash to the bundle's recordHash",
                 {"computed": computed, "bundle": bundle["recordHash"]})

        if link is not None and kind == KIND["Coa"]:
            wanted = normalize_id26(link.get("id") or "")
            ok = wanted is not None and wanted == record["coaId"]
            self.add("record.id", "pass" if ok else "fail", "" if ok else "the record is not the one the link names",
                     {"link": wanted, "record": record["coaId"]})

        if self.issuer is None:
            try:
                self.resolve_issuer(record)
            except FetchError as e:
                return self.finish("ERROR", error=str(e))
        # record.issuer: the trusted issuer, or another registry of the same lab, listed in its
        # verified metadata and linked to it (6.5).
        ok = record["issuer"] == self.issuer
        linked = False
        if not ok:
            mine = issuer_ref(record["issuer"])
            try:
                meta = self.own_metadata()
                linked = (
                    meta is not None
                    and any(r["role"] == "records" and _key(issuer_ref(r)) == _key(mine) for r in meta["registries"])
                    and self.is_linked(mine)
                )
            except ChainError as e:
                return self.finish("ERROR", error=str(e))
            if linked:
                self.at = mine
        self.add("record.issuer", "pass" if ok or linked else "fail", "" if ok or linked else "the record names another issuer",
                 {"record": record["issuer"], "trusted": self.issuer, **({"linked": True} if linked else {})})

        if file_bytes is not None and kind == KIND["Coa"]:
            h = sha256_hex(file_bytes)
            ok = h == record["file"]["sha256"]
            self.add("file.hash", "pass" if ok else "fail", "" if ok else "the file is not the one recorded",
                     {"file": h, "record": record["file"]["sha256"]})

        try:
            view = read_record(self.at_reader(), self.at["issuerId"], computed)
        except ChainError as e:
            return self.finish("ERROR", error=str(e))
        if view is None:
            exists, detail = False, "no record with this hash under the issuer"
        elif view["record"]["kind"] != kind:
            exists, detail = False, f"the record has kind {view['record']['kind']}, not {kind}"
        elif view["effective"] == VOID:
            exists, detail = False, "the record is void"
        else:
            exists, detail = True, ""
        self.add("chain.exists", "pass" if exists else "fail", detail)
        if exists:
            self.view = view
            self.chain_fields(record, view, kind)
            self.status(view, bundle)

        # issuer.binding is a core check, here, when the issuer was resolved from a domain,
        # whatever chain.exists gave; a domain that does not answer is an ERROR.
        core = set(CORE)
        if self.resolved:
            core.add("issuer.binding")
            outcome, detail = self.binding()
            if outcome == "unreachable":
                self.add("issuer.binding", "fail", detail)
                self.result.clear()
                return self.finish("ERROR", error=f"issuer domain unreachable: {detail}")
            self.add("issuer.binding", "pass" if outcome == "pass" else "fail", detail)

        # Verdict: ERROR (above), then PENDING, then INVALID. Extended checks run only for a
        # record every core check accepts.
        self.result["recordHash"] = computed
        if not exists and self.is_pending(link, bundle, record, view):
            return self.finish("PENDING")
        if not exists or any(c["outcome"] == "fail" and c["id"] in core for c in self.checks):
            self.result.pop("status", None)
            return self.finish("INVALID")

        self.extended("chain.finality", self.chain_finality)
        self.extended("time.issue", self.time_issue)
        if kind == KIND["Coa"]:
            self.intake_checks()
        self.batch_checks()
        if kind == KIND["Coa"]:
            outcome, problems = consistency.check(record)
            self.add("results.consistency", outcome, "; ".join(problems))
            self.extended("evidence.inclusion", self.evidence_inclusion)
        self.extended("seal.inclusion", self.seal_inclusion)
        if not self.resolved:
            outcome, detail = self.binding()
            self.add("issuer.binding", "pass" if outcome == "pass" else "warn", detail)
        return self.finish({1: "VALID", 2: "VALID_SUPERSEDED", 3: "REVOKED"}[view["effective"]])

    def is_pending(self, link, bundle, record, view):
        """PENDING (6.7): link mode, so the bundle came from the issuer's own API; no anchor; no
        record under this hash at all; none of record.hash, record.id, record.issuer, file.hash,
        and (when it is core) issuer.binding failed; and the record was issued (a COA's
        report.issuedAt, an intake's receivedAt) within the pending window, or up to the
        allowed clock skew ahead of the verifier's clock."""
        if link is None or "anchor" in bundle or view is not None:
            return False
        if any(c["outcome"] == "fail" and c["id"] in OFF_CHAIN for c in self.checks):
            return False
        issued = record["report"]["issuedAt"] if self.kind == KIND["Coa"] else record["receivedAt"]
        age = self.now - timestamp_seconds(issued)
        return -self.limits["clockSkew"] <= age <= self.limits["pendingWindow"]

    def chain_fields(self, record, view, kind):
        r = view["record"]
        if kind == KIND["Coa"]:
            sup = record["report"].get("supersedes")
            expected = {
                "fileHash": record["file"]["sha256"],
                "purpose": PURPOSE_CODE[record["report"]["purpose"]],
                "supersedes": sup["recordHash"] if sup else ZERO,
            }
        else:
            expected = {"fileHash": ZERO, "purpose": PURPOSE_CODE[record["purpose"]], "supersedes": ZERO}
        actual = {k: r[k] for k in expected}
        wrong = [k for k in expected if expected[k] != actual[k]]
        self.add("chain.fields", "fail" if wrong else "pass", f"{', '.join(wrong)} differ" if wrong else "",
                 {"record": expected, "chain": actual})

    def status(self, view, bundle):
        eff = view["effective"]
        status = {"effective": EFFECTIVE[eff], "recordedAt": view["record"]["recordedAt"]}
        if eff == 2:
            status["successor"] = view["change"]["ref"]
        if eff == 3:
            code = view["change"]["reasonCode"]
            status["reasonCode"] = code
            if code in REASONS:
                status["reason"] = REASONS[code]
            # The notice (7.2): verified when its hash is the on-chain reasonHash.
            notice = (bundle or {}).get("revocation")
            if notice is None:
                status["notice"] = "absent"
            else:
                status["notice"] = "verified" if record_hash(notice) == view["change"]["ref"] else "mismatch"
        self.result["status"] = status
        self.add("chain.status", "pass", status["effective"])
        return status

    # --- extended checks ---

    def chain_finality(self):
        at = self.view["record"]["recordedAt"]
        if self.at_reader().is_final(at):
            return "pass", "", None
        return "warn", "the record is not yet in a finalized block", None

    def time_issue(self):
        at = self.view["record"]["recordedAt"]
        if self.kind == KIND["Coa"]:
            start, limit, name = self.record["report"]["issuedAt"], self.limits["lateRecording"], "issuedAt"
        else:
            start, limit, name = self.record["receivedAt"], self.limits["lateIntake"], "receivedAt"
        delta = at - timestamp_seconds(start)
        ok = -self.limits["earlyRecording"] <= delta <= limit
        detail = "" if ok else f"recorded {delta} s after {name}, outside -{self.limits['earlyRecording']} s to {limit} s"
        return ("pass" if ok else "warn"), detail, {"seconds": delta}

    def intake_checks(self):
        ref = self.record["sample"].get("intake")
        if not ref:
            self.add("intake.exists", "warn", "the record names no intake")
            self.add("intake.batch", "skip")
            self.add("intake.timing", "skip")
            return
        try:
            iv, _ = self.find_record(ref["recordHash"])
        except ChainError as e:
            self.add("intake.exists", "warn", f"could not read the chain: {e}")
            self.add("intake.batch", "skip")
            self.add("intake.timing", "skip")
            return
        if iv is None or iv["record"]["kind"] != KIND["Intake"]:
            problem = "the named intake is not on-chain under the issuer with kind Intake"
        elif iv["effective"] == VOID:
            problem = "the named intake is void"
        else:
            problem = None
        if problem:
            self.add("intake.exists", "fail", problem)
            self.add("intake.batch", "skip")
            self.add("intake.timing", "skip")
            return
        revoked = iv["effective"] == 3
        self.add("intake.exists", "warn" if revoked else "pass", "the intake is revoked" if revoked else "")

        mine, theirs = self.view["record"]["batchRef"], iv["record"]["batchRef"]
        self.add("intake.batch", "pass" if mine == theirs else "fail", "" if mine == theirs else "the intake's batchRef differs",
                 {"intake": theirs, "record": mine})

        i_at, c_at = iv["record"]["recordedAt"], self.view["record"]["recordedAt"]
        problems = []
        if not i_at < c_at:
            problems.append("the intake was not recorded before the COA")
        received = self.record["sample"].get("receivedAt")
        if received and i_at - timestamp_seconds(received) > self.limits["lateIntake"]:
            problems.append("the intake was recorded late after sample.receivedAt")
        self.add("intake.timing", "warn" if problems else "pass", "; ".join(problems), {"intake": i_at, "record": c_at})

    def batch_checks(self):
        try:
            outcome, detail, refs = self.batch_proof()
        except ChainError as e:
            outcome, detail, refs = "warn", f"could not read the chain: {e}", []
        self.add("batch.proof", outcome, detail, {"references": refs} if refs else None)
        if outcome not in ("pass", "warn") or not refs:
            why = "batch history is unavailable for this record" if outcome == "skip" else "the batch's history could not be checked"
            self.add("batch.history", "skip", why)
            return
        try:
            history = self.batch_history(refs)
        except ChainError as e:
            self.add("batch.history", "warn", f"could not read the chain: {e}")
            return
        self.result["history"] = history
        self.add("batch.history", "pass", f"{len(history)} record(s)")

    def authority_metadata(self, auth):
        # The lab's own, whichever of its registries the record is in: verified against the
        # trusted issuer's on-chain metadataHash (6.5).
        if _key(auth) in (_key(self.issuer), _key(self.at)):
            return self.own_metadata()
        meta = auth.get("metadata")
        if meta is None:
            return None
        state = self.network.registry(auth["chainId"], auth["registry"]).get_issuer(auth["issuerId"])
        return meta if state is not None and record_hash(meta) == state["metadataHash"] else None

    def batch_proof(self):
        """batch.proof (6.3, 6.7): (outcome, detail, verified references)."""
        tracking = self.record["sample"].get("tracking")
        on_chain = self.view["record"]["batchRef"]
        if not tracking:
            if on_chain == ZERO:
                return "skip", "the record has no tracking key", []
            return "fail", "the record has no tracking key but its on-chain batchRef is not zero", []
        authorities = [issuer_ref(a) | ({"metadata": a["metadata"]} if "metadata" in a else {})
                       for a in (self.trust.get("authorities") or [self.at])]
        proofs = (self.bundle.get("batch") or {}).get("proofs", [])
        refs, problems, lost = [], [], False
        for auth in authorities:
            meta = self.authority_metadata(auth)
            if meta is None:
                problems.append(f"no metadata for authority {auth['issuerId']} matches its on-chain metadataHash")
                continue
            for key in meta["vrfKeys"]:
                mine = [p for p in proofs if _key(issuer_ref(p["authority"])) == _key(auth) and p["keyId"] == key["id"]]
                good = [p for p in mine if self.batch_verify(key["publicKey"], tracking, p["sigma"])]
                refs.extend(batch_ref_of(p["sigma"]) for p in good)
                if key["status"] == "lost":
                    lost = True  # used when it verifies, ignored when it does not
                elif not mine:
                    problems.append(f"no proof under key {key['id']}")
                elif len(good) != len(mine):
                    problems.append(f"the proof under key {key['id']} does not verify")
        refs = list(dict.fromkeys(refs))
        if problems:
            return "fail", "; ".join(problems), []
        if on_chain not in refs:
            return "fail", "no verified proof gives the on-chain batchRef", []
        if lost:
            return "warn", "the issuer has a lost VRF key; the batch's history may be split", refs
        return "pass", "", refs

    def batch_history(self, refs):
        """Each record once, from each of the lab's registries (6.5), ordered by recordedAt."""
        out, seen = [], set()
        for reg in self.lab_registries():
            reader, iid = self.network.registry(reg["chainId"], reg["registry"]), reg["issuerId"]
            for ref in refs:
                for h in reader.batch_records(iid, ref):
                    if (_key(reg), h) in seen:
                        continue
                    seen.add((_key(reg), h))
                    v = read_record(reader, iid, h)
                    if v is None:
                        raise ChainError(f"batchIndex lists {h}, which has no record")
                    r = v["record"]
                    out.append({
                        "recordHash": h,
                        "kind": r["kind"],
                        "purpose": r["purpose"],
                        "recordedAt": r["recordedAt"],
                        "status": EFFECTIVE[v["effective"]],
                    })
        out.sort(key=lambda e: e["recordedAt"])
        return out

    def evidence_inclusion(self):
        if not self.evidence:
            return "skip", "no evidence proof supplied", None
        listed = {e["leaf"] for e in self.record.get("evidence", [])}
        lab = {_key(r) for r in self.lab_registries()}
        problems, late = [], []
        for i, p in enumerate(self.evidence):
            try:
                check_profile(p)
                schema.EVIDENCE_PROOF.validate(p, f"evidence[{i}]")
            except (ProtocolError, SchemaError) as e:
                problems.append(str(e))
                continue
            lh = record_hash(p["leaf"])
            if lh != p["leafHash"]:
                problems.append(f"evidence[{i}]: the leaf does not hash to leafHash")
                continue
            if _key(issuer_ref(p["leaf"]["issuer"])) not in lab:
                problems.append(f"evidence[{i}]: the leaf names another issuer")
                continue
            if not merkle.verify_inclusion(bytes.fromhex(lh), p["index"], p["size"], [bytes.fromhex(x) for x in p["path"]], bytes.fromhex(p["root"])):
                problems.append(f"evidence[{i}]: the path does not lead to the root")
                continue
            rv, _ = self.find_record(p["root"])
            if rv is None or rv["record"]["kind"] != KIND["EvidenceRoot"] or rv["effective"] == VOID:
                problems.append(f"evidence[{i}]: the root is not recorded under the issuer with kind EvidenceRoot")
                continue
            if lh not in listed:
                problems.append(f"evidence[{i}]: the leaf is not listed in the record's evidence")
                continue
            if rv["record"]["recordedAt"] > self.view["record"]["recordedAt"]:
                late.append(f"evidence[{i}]: the root was recorded after the COA")
        if problems:
            return "fail", "; ".join(problems), None
        if late:
            return "warn", "; ".join(late), None
        return "pass", f"{len(self.evidence)} proof(s)", None

    def accepted_sealers(self):
        if self.trust.get("sealers") is not None:
            return {_key(issuer_ref(s)) for s in self.trust["sealers"]}
        meta = self.own_metadata()
        return {_key(issuer_ref(r)) for r in meta["registries"] if r["role"] == "seal"} if meta else set()

    def seal_inclusion(self):
        """seal.inclusion (8.5): each supplied proof from an accepted sealer verifies."""
        proofs = self.bundle.get("seals", [])
        accepted = self.accepted_sealers() if proofs else set()
        problems, unreadable, sealed = [], [], []
        for i, p in enumerate(proofs):
            a = issuer_ref(p["anchor"])
            if _key(a) not in accepted:
                continue  # ignored, as if not supplied
            s, log = p["seal"], p["log"]
            if issuer_ref(s["issuer"]) != self.at:
                problems.append(f"seals[{i}]: the seal is of another issuer's logs")
                continue
            if not recorded_log_matches(log, self.at["issuerId"], self.computed, self.view):
                problems.append(f"seals[{i}]: the log is not this record's Recorded event")
                continue
            path = [bytes.fromhex(x) for x in p["path"]]
            if not merkle.verify_inclusion(leaf_hash(log), p["index"], s["count"], path, bytes.fromhex(s["root"])):
                problems.append(f"seals[{i}]: the path does not lead to the seal's root")
                continue
            try:
                sv = sealed_on_chain(self.network.registry(a["chainId"], a["registry"]), a["issuerId"], s)
            except ChainError as e:
                unreadable.append(f"seals[{i}]: could not read the seal chain: {e}")
                continue
            if sv is None:
                problems.append(f"seals[{i}]: the seal is not recorded with kind Seal under the sealer")
                continue
            sealed.append({"seal": seal_hash(s), "madeAt": log["blockTimestamp"], "sealedAt": sv["record"]["recordedAt"]})
        if problems:
            return "fail", "; ".join(problems), None
        if sealed:
            return "pass", "", {"seals": sealed}
        if unreadable:
            return "warn", "; ".join(unreadable), None
        if self.now - self.view["record"]["recordedAt"] > self.limits["sealAge"]:
            return "warn", "the record is more than 48 hours old and has no seal proof", None
        return "skip", "no seal proof supplied", None

    # --- file-only mode ---

    def run_file(self, file_bytes):
        if self.issuer is None:
            return self.finish("ERROR", error="file-only mode needs the issuer")
        h = sha256_hex(file_bytes)
        listed = self.trust.get("recordsRegistries") or self.trust.get("registries") or []
        registries = [self.issuer] + [issuer_ref(r) for r in listed]
        found = None
        try:
            for reg in dict.fromkeys(map(_key, registries)):
                chain_id, address, iid = reg
                # Another registry than the trusted issuer's counts only when linked to it (6.5).
                if reg != _key(self.issuer) and not self.is_linked({"chainId": chain_id, "registry": address, "issuerId": iid}):
                    continue
                reader = self.network.registry(chain_id, address)
                rh = reader.record_hash_by_file(iid, h)
                if rh == ZERO:
                    continue
                view = read_record(reader, iid, rh)
                hops = 0
                while view is not None and view["effective"] == VOID and hops < self.limits["supersedesHops"]:
                    rh = view["record"]["supersedes"]
                    view = None if rh == ZERO else read_record(reader, iid, rh)
                    hops += 1
                if view is not None and view["effective"] != VOID and view["record"]["kind"] == KIND["Coa"] and view["record"]["fileHash"] == h:
                    found = (rh, view)
                    break
        except ChainError as e:
            return self.finish("ERROR", error=str(e))
        if found is None:
            self.add("chain.exists", "fail", "no record that is not void has this file hash", {"file": h})
            return self.finish("NOT_FOUND")
        rh, view = found
        self.result["recordHash"] = rh
        self.add("chain.exists", "pass", "", {"file": h})
        self.status(view, None)
        return self.finish({1: "VALID", 2: "VALID_SUPERSEDED", 3: "REVOKED"}[view["effective"]])


def verify_bundle(bundle, trust, network, now, *, link=None, file=None, evidence=(), fetch=None, batch_verify=None, production=False):
    """Bundle mode, or link mode when `link` is {id, baseUrl}: the bundle then came from the
    issuer's own API for that link."""
    run = _Run(trust, network, now, fetch=fetch, evidence=evidence, batch_verify=batch_verify, production=production)
    return run.run_bundle(bundle, link=link, file_bytes=file)


def verify_file(file_bytes, trust, network, now):
    """File-only mode: the file's hash looked up with recordHashByFile."""
    return _Run(trust, network, now).run_file(file_bytes)


def parse_link(url):
    """A verification link `<verifyBaseUrl>/v/<coaId>` as {baseUrl, id} (6.8): the scheme and
    host lowercased, the base path kept, /V/ or /v/, any query or fragment ignored, the id
    normalized per 6.1. None if it is not a link."""
    parts = urllib.parse.urlsplit(url.strip())
    head, sep, tail = parts.path.rpartition("/")
    base_path, v = head.rpartition("/")[0], head.rpartition("/")[2]
    if not sep or v not in ("v", "V") or not parts.scheme or not parts.netloc:
        return None
    coa_id = normalize_id26(tail)
    if coa_id is None:
        return None
    return {"baseUrl": f"{parts.scheme.lower()}://{parts.netloc.lower()}{base_path}", "id": coa_id}
