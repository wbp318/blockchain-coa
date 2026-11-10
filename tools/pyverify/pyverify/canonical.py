"""Canonical JSON (protocol section 6.1): RFC 8785 restricted to the protocol's profile,
and the strict rules for reading JSON text. Standard library only."""

import hashlib
import json
import re
import unicodedata

MEMBER_NAME = re.compile(r"^[a-z][A-Za-z0-9]*$")
MAX_SAFE = 2**53 - 1
MAX_DEPTH = 64


class ProtocolError(ValueError):
    """Input outside the protocol. `code` matches the test vectors' error codes."""

    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code = code


def _has_lone_surrogate(s):
    return any(0xD800 <= ord(c) <= 0xDFFF for c in s)


def check_profile(value, path="$", depth=0):
    """Raise ProtocolError unless `value` is inside the 6.1 profile."""
    if isinstance(value, bool):
        return
    if isinstance(value, int):
        if not -MAX_SAFE <= value <= MAX_SAFE:
            raise ProtocolError("json.number", f"integer out of range at {path}")
        return
    if isinstance(value, float):
        raise ProtocolError("json.number", f"not an integer at {path}")
    if isinstance(value, str):
        if _has_lone_surrogate(value):
            raise ProtocolError("json.surrogate", f"unpaired surrogate at {path}")
        if unicodedata.normalize("NFC", value) != value:
            raise ProtocolError("json.nfc", f"string not in NFC at {path}")
        return
    if value is None:
        raise ProtocolError("json.null", f"null at {path}")
    if isinstance(value, (list, dict)):
        if depth >= MAX_DEPTH:
            raise ProtocolError("json.depth", f"nesting deeper than {MAX_DEPTH} at {path}")
        if isinstance(value, list):
            for i, v in enumerate(value):
                check_profile(v, f"{path}[{i}]", depth + 1)
        else:
            for k, v in value.items():
                if not MEMBER_NAME.match(k):
                    raise ProtocolError("json.name", f"bad member name {k!r} at {path}")
                check_profile(v, f"{path}.{k}", depth + 1)
        return
    raise ProtocolError("json.type", f"{type(value).__name__} at {path}")


def _no_duplicates(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ProtocolError("json.duplicate", f"duplicate member {k!r}")
        out[k] = v
    return out


def _no_float(text):
    raise ProtocolError("json.number", f"not an integer literal: {text}")


def _no_constant(name):
    raise ProtocolError("json.syntax", f"invalid literal {name}")


def parse_json_bytes(data):
    """Parse UTF-8 JSON text strictly (6.1, "Reading JSON text") and check the profile."""
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError as e:
        raise ProtocolError("json.utf8", "invalid UTF-8") from e
    if text.startswith("﻿"):
        raise ProtocolError("json.syntax", "byte order mark")
    try:
        value = json.loads(
            text,
            object_pairs_hook=_no_duplicates,
            parse_float=_no_float,
            parse_constant=_no_constant,
        )
    except ProtocolError:
        raise
    except RecursionError as e:
        raise ProtocolError("json.depth", "nesting too deep") from e
    except json.JSONDecodeError as e:
        raise ProtocolError("json.syntax", str(e)) from e
    check_profile(value)
    return value


def _serialize(v):
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, str):
        # Python's escaping of control characters, quote, and backslash is RFC 8785's;
        # ensure_ascii=False leaves every other character as itself.
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list):
        return "[" + ",".join(_serialize(x) for x in v) + "]"
    # Member names are ASCII, so sorting by code point is sorting by UTF-16 code unit.
    return "{" + ",".join(json.dumps(k) + ":" + _serialize(v[k]) for k in sorted(v)) + "}"


def canonicalize(value):
    """RFC 8785 canonical text for a value inside the profile."""
    check_profile(value)
    return _serialize(value)


def canonical_bytes(value):
    return canonicalize(value).encode("utf-8")


def sha256_hex(data):
    return hashlib.sha256(data).hexdigest()


def record_hash(value):
    """recordHash = SHA-256(UTF-8(JCS(record)))."""
    return sha256_hex(canonical_bytes(value))
