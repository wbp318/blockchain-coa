"""Id26 (protocol section 6.1): 128 bits as 26 characters of Crockford Base32."""

import re

ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
CANONICAL = re.compile(r"^[0-7][0-9A-HJKMNP-TV-Z]{25}$")


def bytes_to_id26(data):
    if len(data) != 16:
        raise ValueError("Id26 encodes 16 bytes")
    n = int.from_bytes(data, "big")
    out = []
    for _ in range(26):
        out.append(ALPHABET[n & 31])
        n >>= 5
    return "".join(reversed(out))


def normalize_id26(text):
    """The canonical Id26, or None. Accepts lowercase and maps I and L to 1, O to 0."""
    if not text.isascii():
        return None
    mapped = text.upper().replace("I", "1").replace("L", "1").replace("O", "0")
    return mapped if CANONICAL.match(mapped) else None
