"""Merkle trees and audit paths exactly as RFC 6962 section 2.1 (protocol 6.4), over 32-byte
leaf data: a leaf node is SHA-256(0x00 || data), an interior node SHA-256(0x01 || left || right),
and an unbalanced tree splits at the largest power of two below the leaf count."""

import hashlib


def leaf_node(data):
    return hashlib.sha256(b"\x00" + data).digest()


def interior_node(left, right):
    return hashlib.sha256(b"\x01" + left + right).digest()


def _split(n):
    k = 1
    while k * 2 < n:
        k *= 2
    return k


def _root(leaves):
    if len(leaves) == 1:
        return leaf_node(leaves[0])
    k = _split(len(leaves))
    return interior_node(_root(leaves[:k]), _root(leaves[k:]))


def root(leaves):
    """The root over a non-empty list of leaf data (bytes). No tree is made with no leaves."""
    if not leaves:
        raise ValueError("no leaves")
    return _root(list(leaves))


def audit_path(index, leaves):
    """The RFC 6962 audit path for the leaf at `index`, nearest the leaf first."""
    leaves = list(leaves)
    if not 0 <= index < len(leaves):
        raise ValueError("index out of range")
    path = []
    while len(leaves) > 1:
        k = _split(len(leaves))
        if index < k:
            path.append(_root(leaves[k:]))
            leaves = leaves[:k]
        else:
            path.append(_root(leaves[:k]))
            leaves = leaves[k:]
            index -= k
    return list(reversed(path))


def root_from_path(data, index, size, path):
    """The root that `path` leads to from the leaf `data` at `index` in a tree of `size`
    leaves (RFC 9162 section 2.1.3.2, the same audit path as RFC 6962), or None if the path
    cannot belong to such a tree."""
    if not 0 <= index < size:
        return None
    fn, sn = index, size - 1
    r = leaf_node(data)
    for p in path:
        if sn == 0:
            return None
        if fn & 1 or fn == sn:
            r = interior_node(p, r)
            if not fn & 1:
                while fn and not fn & 1:
                    fn >>= 1
                    sn >>= 1
        else:
            r = interior_node(r, p)
        fn >>= 1
        sn >>= 1
    return r if sn == 0 else None


def verify_inclusion(data, index, size, path, expected_root):
    """True when `path` leads from the leaf `data` at `index` to `expected_root` (bytes)."""
    return root_from_path(data, index, size, path) == expected_root
