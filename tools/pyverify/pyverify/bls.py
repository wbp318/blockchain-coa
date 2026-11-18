"""BLS12-381 signatures for the batch reference (protocol section 6.3). Standard library only.

The IETF "basic" scheme (draft-irtf-cfrg-bls-signature) with the ciphersuite
BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_: a secret key is an integer modulo r, a public key
is a G1 point (48 bytes compressed), a signature is a G2 point (96 bytes compressed), and a
message hashes to G2 by RFC 9380 (suite BLS12381G2_XMD:SHA-256_SSWU_RO_). Points are written in
the compressed form of the ZCash BLS12-381 serialization.

Written for clarity and enough speed for tests, not for constant time: verification handles no
secret, and sign() exists so the tests can reproduce the vectors from the fixed test key.

Representation. An Fp element is an int in [0, P). An Fp2 element a + b*u (u^2 = -1) is the
tuple (a, b). Fp6 = Fp2[v] / (v^3 - XI) with XI = 1 + u, as a tuple of three Fp2 elements, and
Fp12 = Fp6[w] / (w^2 - v), as a tuple of two Fp6 elements. Every value is kept reduced, so
equality is tuple equality. Points of both groups use one set of curve formulas over Fp2: a G1
point is an Fp2 point whose coordinates have no u part. An affine point is (x, y), a Jacobian
point is (X, Y, Z), and the identity is None in both.
"""

import hashlib

# The field modulus, the order of G1 and G2, and the curve parameter x, which is -X_ABS.
P = 0x1A0111EA397FE69A4B1BA7B6434BACD764774B84F38512BF6730D2A0F6B0F6241EABFFFEB153FFFFB9FEFFFFFFFFAAAB
R = 0x73EDA753299D7D483339D80809A1D80553BDA402FFFE5BFEFFFFFFFF00000001
X_ABS = 0xD201000000010000
HALF = (P - 1) // 2

ZERO2 = (0, 0)
ONE2 = (1, 0)
XI = (1, 1)

# E1: y^2 = x^3 + 4 over Fp, and its twist E2: y^2 = x^3 + 4(1 + u) over Fp2.
B1 = (4, 0)
B2 = (4, 4)

G1 = (
    (0x17F1D3A73197D7942695638C4FA9AC0FC3688C4F9774B905A14E3A3F171BAC586C55E83FF97A1AEFFB3AF00ADB22C6BB, 0),
    (0x08B3F481E3AAA0F1A09E30ED741D8AE4FCF5E095D5D00AF600DB18CB2C04B3EDD03CC744A2888AE40CAA232946C5E7E1, 0),
)
G2 = (
    (
        0x024AA2B2F08F0A91260805272DC51051C6E47AD4FA403B02B4510B647AE3D1770BAC0326A805BBEFD48056C8C121BDB8,
        0x13E02B6052719F607DACD3A088274F65596BD0D09920B61AB5DA61BBDC7F5049334CF11213945D57E5AC7D055D042B7E,
    ),
    (
        0x0CE5D527727D6E118CC9CDC6DA2E351AADFD9BAA8CBDD3A76D429A695160D12C923AC9CC3BACA289E193548608B82801,
        0x0606C4A02EA734CC32ACD2B02BC28B99CB3E287E85A763AF267492AB572E99AB3F370D275CEC1DA1AAA9075FF05F79BE,
    ),
)

DST = b"BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_"

# RFC 9380 section 8.8.2: clear_cofactor(Q) = H_EFF * Q for G2.
H_EFF = int(
    "bc69f08f2ee75b3584c6a0ea91b352888e2a8e9145ad7689986ff031508ffe1329c2f178731db956d82bf015d"
    "1212b02ec0ec69d7477c1ae954cbc06689f6a359894c0adebbf6b4e8020005aaa95551",
    16,
)

# ---------------------------------------------------------------------------------------------
# Fp and Fp2


def fp_is_square(a):
    a %= P
    return a == 0 or pow(a, HALF, P) == 1


def fp_sqrt(a):
    """A square root of a in Fp (P = 3 mod 4), or None."""
    a %= P
    s = pow(a, (P + 1) // 4, P)
    return s if s * s % P == a else None


def f2_add(x, y):
    return ((x[0] + y[0]) % P, (x[1] + y[1]) % P)


def f2_sub(x, y):
    return ((x[0] - y[0]) % P, (x[1] - y[1]) % P)


def f2_neg(x):
    return (-x[0] % P, -x[1] % P)


def f2_mul(x, y):
    a, b = x
    c, d = y
    ac = a * c
    bd = b * d
    return ((ac - bd) % P, ((a + b) * (c + d) - ac - bd) % P)


def f2_sqr(x):
    a, b = x
    return ((a + b) * (a - b) % P, 2 * a * b % P)


def f2_scale(x, k):
    """x times the Fp element (or small integer) k."""
    return (x[0] * k % P, x[1] * k % P)


def f2_mul_xi(x):
    """x * (1 + u)."""
    a, b = x
    return ((a - b) % P, (a + b) % P)


def f2_conj(x):
    return (x[0], -x[1] % P)


def f2_inv(x):
    """1 / x. Raises ValueError for zero."""
    a, b = x
    t = pow(a * a + b * b, -1, P)
    return (a * t % P, -b * t % P)


def f2_pow(x, e):
    out = ONE2
    for bit in bin(e)[2:]:
        out = f2_sqr(out)
        if bit == "1":
            out = f2_mul(out, x)
    return out


def f2_is_square(x):
    # a + b*u is a square in Fp2 exactly when its norm a^2 + b^2 is a square in Fp.
    return fp_is_square(x[0] * x[0] + x[1] * x[1])


def f2_sqrt(x):
    """A square root of x in Fp2, or None. Which of the two roots is unspecified."""
    a, b = x
    if b == 0:
        s = fp_sqrt(a)
        if s is not None:
            return (s, 0)
        s = fp_sqrt(-a)  # (s*u)^2 = -s^2 = a
        return None if s is None else (0, s)
    n = fp_sqrt(a * a + b * b)
    if n is None:
        return None
    inv2 = (P + 1) // 2
    x0 = fp_sqrt((a + n) * inv2)
    if x0 is None:
        x0 = fp_sqrt((a - n) * inv2)
        if x0 is None:
            return None
    root = (x0, b * pow(2 * x0, -1, P) % P)
    return root if f2_sqr(root) == x else None


def f2_sgn0(x):
    """RFC 9380 section 4.1, sgn0 for m = 2."""
    sign_0 = x[0] & 1
    zero_0 = x[0] == 0
    sign_1 = x[1] & 1
    return sign_0 | (zero_0 & sign_1)


# ---------------------------------------------------------------------------------------------
# Fp6 and Fp12

ZERO6 = (ZERO2, ZERO2, ZERO2)
ONE6 = (ONE2, ZERO2, ZERO2)
ONE12 = (ONE6, ZERO6)


def f6_add(x, y):
    return (f2_add(x[0], y[0]), f2_add(x[1], y[1]), f2_add(x[2], y[2]))


def f6_sub(x, y):
    return (f2_sub(x[0], y[0]), f2_sub(x[1], y[1]), f2_sub(x[2], y[2]))


def f6_neg(x):
    return (f2_neg(x[0]), f2_neg(x[1]), f2_neg(x[2]))


def f6_mul(x, y):
    a0, a1, a2 = x
    b0, b1, b2 = y
    t0 = f2_mul(a0, b0)
    t1 = f2_mul(a1, b1)
    t2 = f2_mul(a2, b2)
    # a1*b2 + a2*b1, a0*b1 + a1*b0, a0*b2 + a2*b0 by Karatsuba
    m12 = f2_sub(f2_sub(f2_mul(f2_add(a1, a2), f2_add(b1, b2)), t1), t2)
    m01 = f2_sub(f2_sub(f2_mul(f2_add(a0, a1), f2_add(b0, b1)), t0), t1)
    m02 = f2_sub(f2_sub(f2_mul(f2_add(a0, a2), f2_add(b0, b2)), t0), t2)
    return (f2_add(t0, f2_mul_xi(m12)), f2_add(m01, f2_mul_xi(t2)), f2_add(m02, t1))


def f6_mul_v(x):
    """x * v, using v^3 = XI."""
    return (f2_mul_xi(x[2]), x[0], x[1])


def f6_inv(x):
    a0, a1, a2 = x
    c0 = f2_sub(f2_sqr(a0), f2_mul_xi(f2_mul(a1, a2)))
    c1 = f2_sub(f2_mul_xi(f2_sqr(a2)), f2_mul(a0, a1))
    c2 = f2_sub(f2_sqr(a1), f2_mul(a0, a2))
    t = f2_add(f2_mul(a0, c0), f2_mul_xi(f2_add(f2_mul(a2, c1), f2_mul(a1, c2))))
    ti = f2_inv(t)
    return (f2_mul(c0, ti), f2_mul(c1, ti), f2_mul(c2, ti))


def f12_mul(x, y):
    a0, a1 = x
    b0, b1 = y
    t0 = f6_mul(a0, b0)
    t1 = f6_mul(a1, b1)
    c1 = f6_sub(f6_sub(f6_mul(f6_add(a0, a1), f6_add(b0, b1)), t0), t1)
    return (f6_add(t0, f6_mul_v(t1)), c1)


def f12_sqr(x):
    a0, a1 = x
    t = f6_mul(a0, a1)
    c0 = f6_sub(f6_sub(f6_mul(f6_add(a0, a1), f6_add(a0, f6_mul_v(a1))), t), f6_mul_v(t))
    return (c0, f6_add(t, t))


def f12_conj(x):
    """x^(p^6): w maps to -w."""
    return (x[0], f6_neg(x[1]))


def f12_inv(x):
    a0, a1 = x
    t = f6_inv(f6_sub(f6_mul(a0, a0), f6_mul_v(f6_mul(a1, a1))))
    return (f6_mul(a0, t), f6_neg(f6_mul(a1, t)))


def f12_pow(x, e):
    out = ONE12
    for bit in bin(e)[2:]:
        out = f12_sqr(out)
        if bit == "1":
            out = f12_mul(out, x)
    return out


# x^(p^2) fixes Fp2 and sends w^k to w^k * GAMMA2^k, where GAMMA2 = XI^((p^2 - 1) / 6), because
# w^6 = XI. The coefficient of v^i w^j multiplies w^(2i + j).
_GAMMA2 = f2_pow(XI, (P * P - 1) // 6)
_FROB2 = [f2_pow(_GAMMA2, k) for k in range(6)]


def f12_frob2(x):
    (a0, a1, a2), (b0, b1, b2) = x
    g = _FROB2
    return (
        (a0, f2_mul(a1, g[2]), f2_mul(a2, g[4])),
        (f2_mul(b0, g[1]), f2_mul(b1, g[3]), f2_mul(b2, g[5])),
    )


_HARD = (P**4 - P**2 + 1) // R


def final_exponentiation(f):
    """f^((p^12 - 1) / r)."""
    f = f12_mul(f12_conj(f), f12_inv(f))  # f^(p^6 - 1)
    f = f12_mul(f12_frob2(f), f)  # ^(p^2 + 1)
    return f12_pow(f, _HARD)  # ^((p^4 - p^2 + 1) / r)


# ---------------------------------------------------------------------------------------------
# Curve arithmetic (both groups, over Fp2)


def on_curve(point, b):
    x, y = point
    return f2_sqr(y) == f2_add(f2_mul(f2_sqr(x), x), b)


def to_jacobian(point):
    return None if point is None else (point[0], point[1], ONE2)


def to_affine(point):
    if point is None:
        return None
    x, y, z = point
    zi = f2_inv(z)
    zi2 = f2_sqr(zi)
    return (f2_mul(x, zi2), f2_mul(y, f2_mul(zi2, zi)))


def jac_double(point):
    if point is None:
        return None
    x, y, z = point
    if y == ZERO2:
        return None
    yy = f2_sqr(y)
    s = f2_scale(f2_mul(x, yy), 4)
    m = f2_scale(f2_sqr(x), 3)
    x3 = f2_sub(f2_sqr(m), f2_scale(s, 2))
    y3 = f2_sub(f2_mul(m, f2_sub(s, x3)), f2_scale(f2_sqr(yy), 8))
    return (x3, y3, f2_scale(f2_mul(y, z), 2))


def jac_add(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    x1, y1, z1 = p1
    x2, y2, z2 = p2
    z1z1 = f2_sqr(z1)
    z2z2 = f2_sqr(z2)
    u1 = f2_mul(x1, z2z2)
    u2 = f2_mul(x2, z1z1)
    s1 = f2_mul(y1, f2_mul(z2, z2z2))
    s2 = f2_mul(y2, f2_mul(z1, z1z1))
    h = f2_sub(u2, u1)
    rr = f2_sub(s2, s1)
    if h == ZERO2:
        return jac_double(p1) if rr == ZERO2 else None
    hh = f2_sqr(h)
    hhh = f2_mul(h, hh)
    v = f2_mul(u1, hh)
    x3 = f2_sub(f2_sub(f2_sqr(rr), hhh), f2_scale(v, 2))
    y3 = f2_sub(f2_mul(rr, f2_sub(v, x3)), f2_mul(s1, hhh))
    return (x3, y3, f2_mul(h, f2_mul(z1, z2)))


def jac_mul(point, k):
    out = None
    for bit in bin(k)[2:]:
        out = jac_double(out)
        if bit == "1":
            out = jac_add(out, point)
    return out


def multiply(point, k):
    """k * point for an affine point and k >= 0, affine."""
    return to_affine(jac_mul(to_jacobian(point), k))


def neg(point):
    return None if point is None else (point[0], f2_neg(point[1]))


def in_subgroup(point):
    """r * point is the identity (the order-r subgroup of either curve)."""
    return jac_mul(to_jacobian(point), R) is None


# ---------------------------------------------------------------------------------------------
# Compressed encodings (ZCash BLS12-381 serialization)

_COMPRESSED = 0x80
_INFINITY = 0x40
_SIGN = 0x20


def _split(data, size):
    """The flag bits and the coordinate bytes with the flags cleared. Raises ValueError unless
    `data` is a compressed encoding of the right length with consistent flags."""
    data = bytes(data)
    if len(data) != size:
        raise ValueError(f"expected {size} bytes, got {len(data)}")
    flags = data[0] & 0xE0
    if not flags & _COMPRESSED:
        raise ValueError("not the compressed form")
    body = bytes([data[0] & 0x1F]) + data[1:]
    if flags & _INFINITY and (flags & _SIGN or any(body)):
        raise ValueError("non-canonical encoding of the identity")
    return flags, body


def _fp_from_bytes(data):
    n = int.from_bytes(data, "big")
    if n >= P:
        raise ValueError("coordinate is not less than the field modulus")
    return n


def _fp2_larger(y):
    """y is the lexicographically larger of y and -y (the u part compared first)."""
    return y[1] > HALF or (y[1] == 0 and y[0] > HALF)


def decode_g1(data):
    """The E1 point of a 48-byte compressed encoding, or None for the identity. Raises
    ValueError for any other input, including a non-canonical encoding. No subgroup check."""
    flags, body = _split(data, 48)
    if flags & _INFINITY:
        return None
    x = _fp_from_bytes(body)
    y = fp_sqrt(x * x * x + 4)
    if y is None:
        raise ValueError("x is not on the curve")
    if (y > HALF) != bool(flags & _SIGN):
        y = -y % P
    if y == 0 and flags & _SIGN:
        raise ValueError("sign bit set for y = 0")
    return ((x, 0), (y, 0))


def decode_g2(data):
    """The E2 point of a 96-byte compressed encoding (x.c1 then x.c0), or None for the
    identity. Raises ValueError for any other input, including a non-canonical encoding. No
    subgroup check."""
    flags, body = _split(data, 96)
    if flags & _INFINITY:
        return None
    x = (_fp_from_bytes(body[48:]), _fp_from_bytes(body[:48]))
    y = f2_sqrt(f2_add(f2_mul(f2_sqr(x), x), B2))
    if y is None:
        raise ValueError("x is not on the curve")
    if _fp2_larger(y) != bool(flags & _SIGN):
        y = f2_neg(y)
    if y == ZERO2 and flags & _SIGN:
        raise ValueError("sign bit set for y = 0")
    return (x, y)


def encode_g1(point):
    if point is None:
        return bytes([_COMPRESSED | _INFINITY]) + bytes(47)
    (x, _), (y, _) = point
    out = bytearray(x.to_bytes(48, "big"))
    out[0] |= _COMPRESSED | (_SIGN if y > HALF else 0)
    return bytes(out)


def encode_g2(point):
    if point is None:
        return bytes([_COMPRESSED | _INFINITY]) + bytes(95)
    x, y = point
    out = bytearray(x[1].to_bytes(48, "big") + x[0].to_bytes(48, "big"))
    out[0] |= _COMPRESSED | (_SIGN if _fp2_larger(y) else 0)
    return bytes(out)


# ---------------------------------------------------------------------------------------------
# Hashing to G2 (RFC 9380, suite BLS12381G2_XMD:SHA-256_SSWU_RO_)


def expand_message_xmd(msg, dst, length):
    """RFC 9380 section 5.3.1 with SHA-256."""
    ell = (length + 31) // 32
    if ell > 255 or length > 65535 or len(dst) > 255:
        raise ValueError("expand_message_xmd: input too long")
    dst_prime = dst + bytes([len(dst)])
    b0 = hashlib.sha256(bytes(64) + msg + length.to_bytes(2, "big") + b"\x00" + dst_prime).digest()
    b = hashlib.sha256(b0 + b"\x01" + dst_prime).digest()
    out = b
    for i in range(2, ell + 1):
        b = hashlib.sha256(bytes(p ^ q for p, q in zip(b0, b)) + bytes([i]) + dst_prime).digest()
        out += b
    return out[:length]


def hash_to_field_fp2(msg, count, dst):
    """RFC 9380 section 5.2 with m = 2 and L = 64."""
    size = 64
    data = expand_message_xmd(msg, dst, count * 2 * size)
    elements = [int.from_bytes(data[k * size : (k + 1) * size], "big") % P for k in range(2 * count)]
    return [(elements[2 * i], elements[2 * i + 1]) for i in range(count)]


# E2': y^2 = x^3 + ISO_A x + ISO_B, 3-isogenous to E2 (RFC 9380 section 8.8.2).
ISO_A = (0, 240)
ISO_B = (1012, 1012)
SSWU_Z = (P - 2, P - 1)  # -(2 + u)


def map_to_curve_sswu(u):
    """RFC 9380 section 6.6.2, simplified SWU onto E2'."""
    zu2 = f2_mul(SSWU_Z, f2_sqr(u))
    tv1 = f2_add(f2_sqr(zu2), zu2)  # Z^2 u^4 + Z u^2
    if tv1 == ZERO2:
        x1 = f2_mul(ISO_B, f2_inv(f2_mul(SSWU_Z, ISO_A)))
    else:
        x1 = f2_mul(f2_mul(f2_neg(ISO_B), f2_inv(ISO_A)), f2_add(ONE2, f2_inv(tv1)))
    gx1 = f2_add(f2_add(f2_mul(f2_sqr(x1), x1), f2_mul(ISO_A, x1)), ISO_B)
    if f2_is_square(gx1):
        x, y = x1, f2_sqrt(gx1)
    else:
        x = f2_mul(zu2, x1)
        y = f2_sqrt(f2_add(f2_add(f2_mul(f2_sqr(x), x), f2_mul(ISO_A, x)), ISO_B))
    if f2_sgn0(u) != f2_sgn0(y):
        y = f2_neg(y)
    return (x, y)


def _k(c0, c1=0):
    return (c0 % P, c1 % P)


# RFC 9380 appendix E.3: the 3-isogeny from E2' to E2. Coefficients in increasing degree;
# x_den and y_den are monic, their leading 1 included here.
_ISO_X_NUM = (
    _k(
        0x5C759507E8E333EBB5B7A9A47D7ED8532C52D39FD3A042A88B58423C50AE15D5C2638E343D9C71C6238AAAAAAAA97D6,
        0x5C759507E8E333EBB5B7A9A47D7ED8532C52D39FD3A042A88B58423C50AE15D5C2638E343D9C71C6238AAAAAAAA97D6,
    ),
    _k(0, 0x11560BF17BAA99BC32126FCED787C88F984F87ADF7AE0C7F9A208C6B4F20A4181472AAA9CB8D555526A9FFFFFFFFC71A),
    _k(
        0x11560BF17BAA99BC32126FCED787C88F984F87ADF7AE0C7F9A208C6B4F20A4181472AAA9CB8D555526A9FFFFFFFFC71E,
        0x8AB05F8BDD54CDE190937E76BC3E447CC27C3D6FBD7063FCD104635A790520C0A395554E5C6AAAA9354FFFFFFFFE38D,
    ),
    _k(0x171D6541FA38CCFAED6DEA691F5FB614CB14B4E7F4E810AA22D6108F142B85757098E38D0F671C7188E2AAAAAAAA5ED1),
)
_ISO_X_DEN = (
    _k(0, 0x1A0111EA397FE69A4B1BA7B6434BACD764774B84F38512BF6730D2A0F6B0F6241EABFFFEB153FFFFB9FEFFFFFFFFAA63),
    _k(0xC, 0x1A0111EA397FE69A4B1BA7B6434BACD764774B84F38512BF6730D2A0F6B0F6241EABFFFEB153FFFFB9FEFFFFFFFFAA9F),
    ONE2,
)
_ISO_Y_NUM = (
    _k(
        0x1530477C7AB4113B59A4C18B076D11930F7DA5D4A07F649BF54439D87D27E500FC8C25EBF8C92F6812CFC71C71C6D706,
        0x1530477C7AB4113B59A4C18B076D11930F7DA5D4A07F649BF54439D87D27E500FC8C25EBF8C92F6812CFC71C71C6D706,
    ),
    _k(0, 0x5C759507E8E333EBB5B7A9A47D7ED8532C52D39FD3A042A88B58423C50AE15D5C2638E343D9C71C6238AAAAAAAA97BE),
    _k(
        0x11560BF17BAA99BC32126FCED787C88F984F87ADF7AE0C7F9A208C6B4F20A4181472AAA9CB8D555526A9FFFFFFFFC71C,
        0x8AB05F8BDD54CDE190937E76BC3E447CC27C3D6FBD7063FCD104635A790520C0A395554E5C6AAAA9354FFFFFFFFE38F,
    ),
    _k(0x124C9AD43B6CF79BFBF7043DE3811AD0761B0F37A1E26286B0E977C69AA274524E79097A56DC4BD9E1B371C71C718B10),
)
_ISO_Y_DEN = (
    _k(
        0x1A0111EA397FE69A4B1BA7B6434BACD764774B84F38512BF6730D2A0F6B0F6241EABFFFEB153FFFFB9FEFFFFFFFFA8FB,
        0x1A0111EA397FE69A4B1BA7B6434BACD764774B84F38512BF6730D2A0F6B0F6241EABFFFEB153FFFFB9FEFFFFFFFFA8FB,
    ),
    _k(0, 0x1A0111EA397FE69A4B1BA7B6434BACD764774B84F38512BF6730D2A0F6B0F6241EABFFFEB153FFFFB9FEFFFFFFFFA9D3),
    _k(0x12, 0x1A0111EA397FE69A4B1BA7B6434BACD764774B84F38512BF6730D2A0F6B0F6241EABFFFEB153FFFFB9FEFFFFFFFFAA99),
    ONE2,
)


def _poly(coefficients, x):
    out = ZERO2
    for c in reversed(coefficients):
        out = f2_add(f2_mul(out, x), c)
    return out


def iso_map(point):
    """The 3-isogeny E2' -> E2. None (the identity) where a denominator vanishes."""
    x, y = point
    x_den = _poly(_ISO_X_DEN, x)
    y_den = _poly(_ISO_Y_DEN, x)
    if x_den == ZERO2 or y_den == ZERO2:
        return None
    return (
        f2_mul(_poly(_ISO_X_NUM, x), f2_inv(x_den)),
        f2_mul(y, f2_mul(_poly(_ISO_Y_NUM, x), f2_inv(y_den))),
    )


def hash_to_g2(msg, dst=DST):
    """RFC 9380 hash_to_curve: an affine point of G2 (None only with negligible probability)."""
    u0, u1 = hash_to_field_fp2(msg, 2, dst)
    q0 = to_jacobian(iso_map(map_to_curve_sswu(u0)))
    q1 = to_jacobian(iso_map(map_to_curve_sswu(u1)))
    return to_affine(jac_mul(jac_add(q0, q1), H_EFF))


# ---------------------------------------------------------------------------------------------
# The optimal ate pairing


def _line(lam, xt, yt, xp, yp):
    """The line through the twist point (xt, yt) with slope lam, at the G1 point (xp, yp),
    times w^3. Untwisting sends (x, y) on E2 to (x / w^2, y / w^3) on E1 over Fp12 and the slope
    to lam / w, so w^3 * l(P) = (lam*xt - yt) - lam*xp * w^2 + yp * w^3, with w^2 = v and
    w^3 = v*w. The factor w^3 lies in a proper subfield, which the final exponentiation
    removes."""
    return ((f2_sub(f2_mul(lam, xt), yt), f2_scale(lam, -xp), ZERO2), (ZERO2, (yp, 0), ZERO2))


def miller_loop(pairs):
    """The product over (P in G1, Q in G2) pairs, affine and not the identity, of the Miller
    function f_{|x|, Q}(P), conjugated because x is negative."""
    f = ONE12
    points = [(p[0][0], p[1][0], q) for p, q in pairs]
    ts = [q for _, q in pairs]
    for bit in bin(X_ABS)[3:]:
        f = f12_sqr(f)
        for k, (xp, yp, q) in enumerate(points):
            xt, yt = ts[k]
            lam = f2_mul(f2_scale(f2_sqr(xt), 3), f2_inv(f2_scale(yt, 2)))
            f = f12_mul(f, _line(lam, xt, yt, xp, yp))
            x3 = f2_sub(f2_sqr(lam), f2_scale(xt, 2))
            xt, yt = x3, f2_sub(f2_mul(lam, f2_sub(xt, x3)), yt)
            if bit == "1":
                xq, yq = q
                lam = f2_mul(f2_sub(yq, yt), f2_inv(f2_sub(xq, xt)))
                f = f12_mul(f, _line(lam, xt, yt, xp, yp))
                x3 = f2_sub(f2_sub(f2_sqr(lam), xt), xq)
                xt, yt = x3, f2_sub(f2_mul(lam, f2_sub(xt, x3)), yt)
            ts[k] = (xt, yt)
    return f12_conj(f)


def pairing(p, q):
    """e(P, Q) for affine P in G1 and Q in G2."""
    if p is None or q is None:
        return ONE12
    return final_exponentiation(miller_loop([(p, q)]))


# ---------------------------------------------------------------------------------------------
# The basic scheme


def public_key(secret_key):
    """SkToPk: the 48-byte compressed public key."""
    if not 1 <= secret_key < R:
        raise ValueError("secret key out of range")
    return encode_g1(multiply(G1, secret_key))


def sign(secret_key, message):
    """CoreSign: the 96-byte compressed signature."""
    if not 1 <= secret_key < R:
        raise ValueError("secret key out of range")
    return encode_g2(multiply(hash_to_g2(bytes(message)), secret_key))


def verify(public_key, message, signature):
    """CoreVerify with KeyValidate: True exactly when both encodings are canonical, neither point
    is the identity, both are in their order-r subgroups, and e(pk, H(m)) == e(G1, sig).
    False, never an exception, for any bad input."""
    try:
        if not isinstance(message, (bytes, bytearray, memoryview)):
            return False
        if not isinstance(public_key, (bytes, bytearray)) or not isinstance(signature, (bytes, bytearray)):
            return False
        pk = decode_g1(public_key)
        sig = decode_g2(signature)
        if pk is None or sig is None:
            return False
        if not in_subgroup(pk) or not in_subgroup(sig):
            return False
        h = hash_to_g2(bytes(message))
        if h is None:
            return False
        # e(pk, H(m)) * e(-G1, sig) == 1, with one final exponentiation for both.
        return final_exponentiation(miller_loop([(pk, h), (neg(G1), sig)])) == ONE12
    except Exception:
        return False
