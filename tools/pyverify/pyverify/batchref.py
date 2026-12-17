"""The batch reference (protocol section 6.3): tracking-id normalization, the signed message,
the reference itself, and checking a proof. Standard library only."""

import hashlib
import re
import unicodedata

from . import bls
from .canonical import ProtocolError

SCHEMES = ("metrc", "biotrack", "ccrs", "lot", "pbi", "other")
MESSAGE_PREFIX = b"coa-batchref-v1"
OUTPUT_PREFIX = b"coa-batchref-v1:out"
_KEPT = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789|")
_SIGMA_HEX = re.compile(r"[0-9a-f]{192}")
_PUBLIC_KEY_HEX = re.compile(r"[0-9a-f]{96}")


def normalize_tracking_id(scheme, id):
    """The normalized tracking id: NFKC, refuse anything still outside ASCII, uppercase a-z, and
    keep only A-Z, 0-9, and |. Raises ProtocolError (code "batch.tracking") for an unknown scheme
    or an id that normalizes to nothing, or, in the lot scheme, to anything but exactly one |
    with characters on both sides, or, in any other scheme, to anything containing |, or, in the pbi
    scheme, to anything but exactly twelve digits."""
    if scheme not in SCHEMES:
        raise ProtocolError("batch.tracking", f"unknown tracking scheme {scheme!r}")
    if not isinstance(id, str):
        raise ProtocolError("batch.tracking", "tracking id is not a string")
    text = unicodedata.normalize("NFKC", id)
    if not text.isascii():
        raise ProtocolError("batch.tracking", "tracking id has a character outside ASCII after NFKC")
    out = "".join(c for c in text.upper() if c in _KEPT)
    if not out:
        raise ProtocolError("batch.tracking", "tracking id is empty after normalization")
    if scheme == "lot":
        left, bar, right = out.partition("|")
        if not bar or not left or not right or "|" in right:
            raise ProtocolError("batch.tracking", "a lot id needs exactly one | with characters on both sides")
    elif "|" in out:
        raise ProtocolError("batch.tracking", f"| is not allowed in a {scheme} id")
    if scheme == "pbi" and not re.fullmatch(r"[0-9]{12}", out):
        raise ProtocolError("batch.tracking", "a pbi id is twelve digits: a five-digit gin code and a seven-digit bale number")
    return out


def batch_message(scheme, jurisdiction, normalized_id):
    """"coa-batchref-v1" 0x00 scheme 0x00 jurisdiction 0x00 normalizedId, each part UTF-8."""
    parts = (scheme.encode("utf-8"), jurisdiction.encode("utf-8"), normalized_id.encode("utf-8"))
    return b"\x00".join((MESSAGE_PREFIX, *parts))


def batch_ref(sigma):
    """batchRef = SHA-256("coa-batchref-v1:out" 0x00 sigma) over sigma's 96 bytes, as hex."""
    return hashlib.sha256(OUTPUT_PREFIX + b"\x00" + bytes(sigma)).hexdigest()


def verify_proof(public_key_hex, tracking, sigma_hex):
    """BLS.Verify(publicKey, message, sigma) for a record's sample.tracking. False, never an
    exception, for any failure: an invalid tracking id, hex that is not the lowercase canonical
    length, a non-canonical or identity point, a point outside its subgroup, or a bad signature."""
    try:
        if not isinstance(public_key_hex, str) or not _PUBLIC_KEY_HEX.fullmatch(public_key_hex):
            return False
        if not isinstance(sigma_hex, str) or not _SIGMA_HEX.fullmatch(sigma_hex):
            return False
        scheme = tracking["scheme"]
        jurisdiction = tracking["jurisdiction"]
        if not isinstance(scheme, str) or not isinstance(jurisdiction, str):
            return False
        message = batch_message(scheme, jurisdiction, normalize_tracking_id(scheme, tracking["id"]))
        return bls.verify(bytes.fromhex(public_key_hex), message, bytes.fromhex(sigma_hex))
    except Exception:
        return False
