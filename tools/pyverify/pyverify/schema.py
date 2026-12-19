"""Document shapes (protocol 6.2 to 6.6, 7.2, 8.5), written from docs/protocol.md.

Each shape is a small declarative tree: `Obj` (required and optional members, nothing else),
`Arr`, `Str`, and `Int`, plus the cross-member rules the document states with each member.
`validate` raises SchemaError naming the member at fault. The 6.1 profile (integers in range,
NFC, member names, depth) is checked separately by canonical.check_profile, which callers run
first; these shapes add the document conventions of 6.2 (every string non-empty, an optional
array non-empty, ids at least 1) and the members of each document."""

import calendar
import re
from datetime import date, datetime

from .canonical import MAX_SAFE


class SchemaError(ValueError):
    def __init__(self, path, message):
        super().__init__(f"{path}: {message}")
        self.path = path


def _fail(path, message):
    raise SchemaError(path, message)


class Str:
    def __init__(self, pattern=None, enum=None, const=None, check=None, empty=False):
        self.pattern = re.compile(pattern) if pattern else None
        self.enum = tuple(enum) if enum else None
        self.const = const
        self.check = check
        self.empty = empty

    def validate(self, v, path):
        if not isinstance(v, str):
            _fail(path, "not a string")
        if v == "" and not self.empty:
            _fail(path, "empty string")
        if self.const is not None and v != self.const:
            _fail(path, f"must be {self.const!r}")
        if self.enum is not None and v not in self.enum:
            _fail(path, f"must be one of {', '.join(self.enum)}")
        if self.pattern is not None and not self.pattern.fullmatch(v):
            _fail(path, "malformed")
        if self.check is not None and not self.check(v):
            _fail(path, "malformed")


class Int:
    def __init__(self, minimum=0, maximum=MAX_SAFE, const=None, enum=None):
        self.minimum = minimum
        self.maximum = maximum
        self.const = const
        self.enum = tuple(enum) if enum else None

    def validate(self, v, path):
        if isinstance(v, bool) or not isinstance(v, int):
            _fail(path, "not an integer")
        if self.const is not None and v != self.const:
            _fail(path, f"must be {self.const}")
        if self.enum is not None and v not in self.enum:
            _fail(path, f"must be one of {', '.join(map(str, self.enum))}")
        if not self.minimum <= v <= self.maximum:
            _fail(path, f"out of range {self.minimum} to {self.maximum}")


class Arr:
    def __init__(self, item, min_items=0, max_items=None):
        self.item = item
        self.min_items = min_items
        self.max_items = max_items

    def validate(self, v, path):
        if not isinstance(v, list):
            _fail(path, "not an array")
        if len(v) < self.min_items:
            _fail(path, f"needs at least {self.min_items} element(s)")
        if self.max_items is not None and len(v) > self.max_items:
            _fail(path, f"has more than {self.max_items} elements")
        for i, x in enumerate(v):
            self.item.validate(x, f"{path}[{i}]")


class Obj:
    def __init__(self, required=None, optional=None, ext=False, rules=()):
        self.required = dict(required or {})
        self.optional = dict(optional or {})
        self.ext = ext
        self.rules = tuple(rules)

    def validate(self, v, path):
        if not isinstance(v, dict):
            _fail(path, "not an object")
        for k in v:
            if k not in self.required and k not in self.optional and not (self.ext and k == "ext"):
                _fail(f"{path}.{k}", "member not defined")
        for k in self.required:
            if k not in v:
                _fail(f"{path}.{k}", "required member missing")
        for k, spec in (*self.required.items(), *self.optional.items()):
            if k in v:
                spec.validate(v[k], f"{path}.{k}")
        if self.ext and "ext" in v and not isinstance(v["ext"], dict):
            _fail(f"{path}.ext", "not an object")
        for rule in self.rules:
            rule(v, path)


class Present:
    """Any value: a member whose content another check covers (a bundle's record)."""

    def validate(self, v, path):
        pass


# --- Scalars (6.1) -----------------------------------------------------------------------

TIMESTAMP_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z")
DATE_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")


def _valid_date(s):
    m = DATE_RE.fullmatch(s)
    try:
        return bool(m) and date(*map(int, m.groups())) is not None
    except ValueError:
        return False


def _valid_timestamp(s):
    m = TIMESTAMP_RE.fullmatch(s)
    try:
        return bool(m) and datetime(*map(int, m.groups())) is not None
    except ValueError:
        return False


def timestamp_seconds(s):
    """A Timestamp as seconds since the Unix epoch."""
    m = TIMESTAMP_RE.fullmatch(s)
    if not m or not _valid_timestamp(s):
        raise ValueError(f"not a Timestamp: {s!r}")
    return calendar.timegm(tuple(map(int, m.groups())))


HASH = Str(r"[0-9a-f]{64}")
ADDRESS = Str(r"0x[0-9a-f]{40}")
TX_HASH = Str(r"0x[0-9a-f]{64}")
DECIMAL = Str(r"-?(0|[1-9][0-9]*)(\.[0-9]+)?")
TIMESTAMP = Str(check=_valid_timestamp)
DATE = Str(check=_valid_date)
ID26 = Str(r"[0-7][0-9A-HJKMNP-TV-Z]{25}")
NONCE = Str(r"[0-9a-f]{32}")
JURISDICTION = Str(r"[A-Z]{2}(-[A-Z0-9]{1,3})?")
LANGUAGE = Str(r"[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}", check=lambda v: len(v) <= 35)
KEY_ID = Str(r"[a-z0-9-]{1,32}")
SIGMA = Str(r"[0-9a-f]{192}")
PUBLIC_KEY = Str(r"[0-9a-f]{96}")
TEXT = Str()
ID = Int(minimum=1)
COUNT = Int()

PURPOSES = ("compliance", "rnd", "retest", "qa", "regulatory", "other")
PURPOSE_CODE = {"compliance": 1, "rnd": 2, "retest": 3, "qa": 4, "regulatory": 5, "other": 255}
MATRICES = (
    "flower", "preroll", "infused-preroll", "concentrate", "vape", "edible", "beverage",
    "tincture", "topical", "capsule", "plant-material", "cotton-lint", "cottonseed", "other",
)
PANEL_CODES = (
    "cannabinoids", "terpenes", "pesticides", "heavy-metals", "microbials", "mycotoxins",
    "residual-solvents", "moisture", "water-activity", "foreign-material", "hvi", "other",
)
EVIDENCE_KINDS = ("raw-data", "sequence", "calibration", "qc", "worksheet", "audit-log", "document", "bale-record", "other")
SUMMARY_KEYS = (
    "delta9Thc", "thca", "totalDelta9Thc", "totalThc", "cbd", "cbda", "totalCbd",
    "totalCannabinoids", "totalTerpenes",
)
REVOCATION_CODES = (1, 2, 3, 4, 5, 255)

PURPOSE = Str(enum=PURPOSES)
MATRIX = Str(enum=MATRICES)
COLLECTED_BY = Str(enum=("lab", "client", "third-party"))
ISSUER_REF = Obj({"chainId": ID, "registry": ADDRESS, "issuerId": ID})
QUANTITY = Obj({"value": DECIMAL, "unit": TEXT})
PARTY = Obj(
    {"role": Str(enum=("client", "distributor", "cultivator", "manufacturer", "processor", "ginner", "warehouse", "merchant", "mill", "other")), "name": TEXT},
    {"license": TEXT, "address": TEXT},
)
TRACKING = Obj(
    {"scheme": Str(enum=("metrc", "biotrack", "ccrs", "lot", "pbi", "other")), "jurisdiction": JURISDICTION, "id": TEXT},
    {"samplePackageId": TEXT},
)
BATCH = Obj({}, {"number": TEXT, "size": QUANTITY})


def _envelope(type_):
    return {"type": Str(const=type_), "v": Int(const=1), "nonce": NONCE, "issuer": ISSUER_REF}


# --- COA record (6.2.1, 6.2.3, 6.2.4) -----------------------------------------------------


def _analyte_value(v, path):
    if v["qualifier"] in ("eq", "gt") and "value" not in v:
        _fail(f"{path}.value", f"required when qualifier is {v['qualifier']}")


def _sampler(v, path):
    if "name" not in v and "id" not in v:
        _fail(path, "needs name or id")


def _revision(v, path):
    if "supersedes" in v and v["revision"] < 1:
        _fail(f"{path}.revision", "at least 1 when supersedes is present")


ANALYTE = Obj(
    {"name": TEXT, "qualifier": Str(enum=("eq", "lt-loq", "nd", "gt", "detected", "not-detected"))},
    {
        "key": TEXT, "cas": TEXT, "value": DECIMAL, "unit": TEXT, "uncertainty": DECIMAL,
        "lod": DECIMAL, "loq": DECIMAL, "limit": QUANTITY, "status": Str(enum=("pass", "fail")),
    },
    rules=[_analyte_value],
)
PANEL = Obj(
    {"code": Str(enum=PANEL_CODES), "status": Str(enum=("pass", "fail", "tested", "not-tested"))},
    {
        "method": Obj({}, {"technique": TEXT, "sop": TEXT, "instrument": TEXT}),
        "analyzedAt": TIMESTAMP,
        "subcontractedTo": TEXT,
        "analytes": Arr(ANALYTE, 1),
    },
)
RESULTS = Obj(
    {"panels": Arr(PANEL, 1)},
    {
        "basis": Str(enum=("as-received", "dry-weight")),
        "moisture": QUANTITY,
        "summary": Obj({}, {k: QUANTITY for k in SUMMARY_KEYS}),
    },
)
SUPERSEDES = Obj(
    {
        "recordHash": HASH,
        "coaId": ID26,
        "reasonCode": Str(enum=("minor-correction", "result-correction", "administrative", "other")),
        "reason": TEXT,
    },
    {"authorization": Obj({"authority": TEXT, "reference": TEXT, "date": DATE})},
)
REPORT = Obj(
    {
        "number": TEXT,
        "revision": COUNT,
        "issuedAt": TIMESTAMP,
        "purpose": PURPOSE,
        "result": Str(enum=("pass", "fail", "none")),
        "approvedBy": Arr(Obj({"name": TEXT, "title": TEXT}), 1),
    },
    {
        "jurisdiction": JURISDICTION,
        "profile": TEXT,
        "expiresOn": DATE,
        "language": LANGUAGE,
        "supersedes": SUPERSEDES,
    },
    rules=[_revision],
)
LAB = Obj(
    {"name": TEXT, "licenses": Arr(Obj({"jurisdiction": JURISDICTION, "number": TEXT}))},
    {"accreditations": Arr(Obj({"standard": TEXT, "body": TEXT, "certificate": TEXT}), 1), "address": TEXT},
)
COA_SAMPLE = Obj(
    {"labSampleId": TEXT, "name": TEXT, "matrix": MATRIX},
    {
        "strain": TEXT,
        "tracking": TRACKING,
        "batch": BATCH,
        "sampleSize": QUANTITY,
        "collectedAt": TIMESTAMP,
        "receivedAt": TIMESTAMP,
        "collectedBy": COLLECTED_BY,
        "sampler": Obj({}, {"name": TEXT, "id": TEXT}, rules=[_sampler]),
        "intake": Obj({"recordHash": HASH}),
        "photoSha256": Arr(HASH, 1),
    },
)
FILE = Obj(
    {"name": TEXT, "mediaType": Str(const="application/pdf"), "size": Int(minimum=1), "sha256": HASH},
    {"sourceSha256": HASH},
)
COA_RECORD = Obj(
    {**_envelope("coa"), "coaId": ID26, "report": REPORT, "lab": LAB, "sample": COA_SAMPLE, "file": FILE, "results": RESULTS},
    {"parties": Arr(PARTY, 1), "evidence": Arr(Obj({"leaf": HASH, "kind": Str(enum=EVIDENCE_KINDS)}, {"label": TEXT}), 1)},
    ext=True,
)

# --- Intake record (6.2.2) -----------------------------------------------------------------

INTAKE_SAMPLE = Obj(
    {"labSampleId": TEXT, "matrix": MATRIX},
    {
        "name": TEXT,
        "tracking": TRACKING,
        "batch": BATCH,
        "sampleSize": QUANTITY,
        "collectedAt": TIMESTAMP,
        "collectedBy": COLLECTED_BY,
        "containerCount": COUNT,
        "condition": Str(enum=("accepted", "accepted-with-deviation", "rejected")),
        "conditionNotes": TEXT,
        "photoSha256": Arr(HASH, 1),
        "custodyFormSha256": HASH,
    },
)
INTAKE_RECORD = Obj(
    {**_envelope("intake"), "intakeId": ID26, "receivedAt": TIMESTAMP, "purpose": PURPOSE, "sample": INTAKE_SAMPLE},
    {"parties": Arr(PARTY, 1), "requestedPanels": Arr(Str(enum=PANEL_CODES), 1)},
    ext=True,
)

# --- Evidence leaf and proof (6.4) ---------------------------------------------------------

AUDIT_LOG_PATH = re.compile(r"audit-log/(0|[1-9][0-9]*)-(0|[1-9][0-9]*)")


def _manifest(v, path):
    entries = v["manifest"]
    previous = None
    for i, e in enumerate(entries):
        p = e["path"]
        here = f"{path}.manifest[{i}].path"
        if "\\" in p or any(seg in ("", ".", "..") for seg in p.split("/")):
            _fail(here, "not a relative path of non-empty segments")
        # Python compares str by code point, which is the order 6.4 requires.
        if previous is not None and not previous < p:
            _fail(here, "not in strictly increasing order of path")
        previous = p
    if v["kind"] == "audit-log":
        if len(entries) != 1:
            _fail(f"{path}.manifest", "an audit-log leaf has a single entry")
        m = AUDIT_LOG_PATH.fullmatch(entries[0]["path"])
        if not m:
            _fail(f"{path}.manifest[0].path", "not audit-log/<first>-<last>")
        first, last = int(m.group(1)), int(m.group(2))
        if last < first or entries[0]["size"] != last - first + 1:
            _fail(f"{path}.manifest[0].size", "not the number of entries covered")


def _index_below(index, bound):
    def rule(v, path):
        if not v[index] < v[bound]:
            _fail(f"{path}.{index}", f"not below {bound}")

    return rule


EVIDENCE_LEAF = Obj(
    {
        **_envelope("evidence"),
        "kind": Str(enum=EVIDENCE_KINDS),
        "createdAt": TIMESTAMP,
        "manifest": Arr(Obj({"path": TEXT, "size": COUNT, "sha256": HASH}), 1),
    },
    {"source": Obj({}, {"instrument": TEXT, "host": TEXT, "software": TEXT}), "labSampleIds": Arr(TEXT, 1)},
    ext=True,
    rules=[_manifest],
)
EVIDENCE_PROOF = Obj(
    {"leaf": EVIDENCE_LEAF, "leafHash": HASH, "root": HASH, "index": COUNT, "size": Int(minimum=1), "path": Arr(HASH)},
    rules=[_index_below("index", "size")],
)

# --- Issuer metadata (6.5) -----------------------------------------------------------------

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST = rf"{_LABEL}(?:\.{_LABEL})*"
DOMAIN = Str(_HOST)
# https://, a lowercase host, an optional port, an optional path; no user name, query,
# fragment, or trailing "/". http://localhost and http://127.0.0.1 for development.
VERIFY_BASE_URL = Str(
    rf"(?:https://{_HOST}|http://(?:localhost|127\.0\.0\.1))(?::[1-9][0-9]{{0,4}})?(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)*"
)
LOOKUP_URL = Str(r"https://\S+")
EMAIL = Str(r"[^\s@]+@[^\s@]+\.[^\s@]+")


def _block_range(v, path):
    if "toBlock" in v and v["toBlock"] < v["fromBlock"]:
        _fail(f"{path}.toBlock", "before fromBlock")


def _lost_at(v, path):
    if ("lostAt" in v) != (v["status"] == "lost"):
        _fail(f"{path}.lostAt", "present exactly when status is lost")


def _vrf_keys(v, path):
    ids = [k["id"] for k in v["vrfKeys"]]
    if len(set(ids)) != len(ids):
        _fail(f"{path}.vrfKeys", "key ids are not unique")
    if sum(k["status"] == "active" for k in v["vrfKeys"]) > 1:
        _fail(f"{path}.vrfKeys", "more than one active key")


ISSUER_METADATA = Obj(
    {
        "type": Str(const="issuer"),
        "v": Int(const=1),
        "name": TEXT,
        "domain": DOMAIN,
        "verifyBaseUrl": VERIFY_BASE_URL,
        "licenses": Arr(Obj({"jurisdiction": JURISDICTION, "authority": TEXT, "number": TEXT}, {"lookupUrl": LOOKUP_URL})),
        "accreditations": Arr(Obj({"standard": TEXT, "body": TEXT, "certificate": TEXT}, {"lookupUrl": LOOKUP_URL})),
        "registries": Arr(
            Obj(
                {
                    "chainId": ID,
                    "address": ADDRESS,
                    "issuerId": ID,
                    "role": Str(enum=("records", "seal")),
                    "fromBlock": COUNT,
                },
                {"toBlock": COUNT},
                rules=[_block_range],
            ),
            1,
        ),
        "vrfKeys": Arr(
            Obj(
                {
                    "id": KEY_ID,
                    "alg": Str(const="bls12381-basic-v1"),
                    "publicKey": PUBLIC_KEY,
                    "status": Str(enum=("active", "retired", "lost")),
                    "validFrom": TIMESTAMP,
                },
                {"lostAt": TIMESTAMP},
                rules=[_lost_at],
            )
        ),
        "disclosure": Obj({"batchHistory": Str(const="count-status")}),
        "contact": Obj({"email": EMAIL}),
        "updatedAt": TIMESTAMP,
    },
    {"displayName": TEXT},
    rules=[_vrf_keys],
)

# --- Revocation notice (7.2) ---------------------------------------------------------------

REVOCATION = Obj(
    {
        "type": Str(const="revocation"),
        "v": Int(const=1),
        "nonce": NONCE,
        "issuer": ISSUER_REF,
        "recordHash": HASH,
        "reasonCode": Int(enum=REVOCATION_CODES),
        "reason": TEXT,
        "date": DATE,
    }
)

# --- Seal document and seal proof (8.5) ----------------------------------------------------


def _seal_range(v, path):
    if v["toBlock"] < v["fromBlock"]:
        _fail(f"{path}.toBlock", "before fromBlock")


def _log_in_seal(v, path):
    if not v["index"] < v["seal"]["count"]:
        _fail(f"{path}.index", "not below seal.count")
    if not v["seal"]["fromBlock"] <= v["log"]["blockNumber"] <= v["seal"]["toBlock"]:
        _fail(f"{path}.log.blockNumber", "outside the seal's block range")


SEAL = Obj(
    {
        "type": Str(const="seal"),
        "v": Int(const=1),
        "issuer": ISSUER_REF,
        "fromBlock": COUNT,
        "toBlock": COUNT,
        "count": Int(minimum=1),
        "root": HASH,
    },
    {"prev": HASH},
    rules=[_seal_range],
)
LOG = Obj(
    {
        "blockNumber": COUNT,
        "blockTimestamp": COUNT,
        "logIndex": COUNT,
        "topics": Arr(HASH, 1, 4),
        "data": Str(r"(?:[0-9a-f]{2})*", empty=True),
    }
)
SEAL_PROOF = Obj(
    {
        "seal": SEAL,
        "log": LOG,
        "index": COUNT,
        "path": Arr(HASH),
        "anchor": Obj({"chainId": ID, "registry": ADDRESS, "issuerId": ID, "txHash": TX_HASH}),
    },
    rules=[_log_in_seal],
)

# --- Bundles (6.6) -------------------------------------------------------------------------


def _bundle(type_):
    return Obj(
        {
            "type": Str(const=type_),
            "v": Int(const=1),
            "record": Present(),
            "recordHash": HASH,
            "issuerMetadata": ISSUER_METADATA,
        },
        {
            "anchor": Obj(
                {
                    "chainId": ID,
                    "registry": ADDRESS,
                    "issuerId": ID,
                    "txHash": TX_HASH,
                    "blockNumber": COUNT,
                    "recordedAt": TIMESTAMP,
                }
            ),
            "batch": Obj({"proofs": Arr(Obj({"authority": ISSUER_REF, "keyId": KEY_ID, "sigma": SIGMA}), 1)}),
            "seals": Arr(SEAL_PROOF, 1),
            "revocation": REVOCATION,
        },
    )


COA_BUNDLE = _bundle("coa-bundle")
INTAKE_BUNDLE = _bundle("intake-bundle")
