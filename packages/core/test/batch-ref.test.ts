import { bls12_381 } from "@noble/curves/bls12-381.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  acceptedBatchProofs,
  batchRefFromSigma,
  batchRefMessage,
  defaultTrustPolicy,
  normalizeTrackingId,
  ProtocolError,
  signBatchRef,
  type Tracking,
  type TrustPolicy,
  verifyBatchProof,
  vrfPublicKey,
} from "../src/index.ts";
import { sigma as fixtureSigma, issuer } from "./fixtures.ts";

// Fixed test key. Its public key is the well-known one from the Ethereum consensus tests.
const SK = hexToBytes("263dbd792f5b1be47ed85f8938c0f29586af0d3ac7b977f21c278fe1462040e3");
const PK =
  "a491d1b0ecd9bb917989f0e74f0dea0422eac4a873e5e2644f368dffb9a6e20fd6e10c1b77654d067c0618f6e5a7f79a";

const lot: Tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" };
const metrc: Tracking = { scheme: "metrc", jurisdiction: "US-CA", id: "1a4ff0300000029000000123" };

// Reference values computed independently with py_ecc 8.0.0 (G2Basic) and Python's hashlib.
const REF = {
  lot: {
    message: "636f612d62617463687265662d7631006c6f740055532d54580048454d50397c4c4f543432",
    sigma:
      "a9c8d9b5527bace2871b2977496776f5e2f81519195adbfb7546cfd2cb1ababdaf084b3c52a0c1010e949a40476c572704063aa776fa6c58e79808a493d61f3d340c085e03af71808631abbaec01c60146b13d224359c0e894459e59f538e7d8",
    batchRef: "f7113139c262e7d1fa2a40e6889d37a4fa06ebd7091acced47fc3aa1decf7fb5",
  },
  metrc: {
    message:
      "636f612d62617463687265662d7631006d657472630055532d434100314134464630333030303030303239303030303030313233",
    sigma:
      "b780bc1dedf79a46adde7cdeb930657a53e8205901a1c97f78196f2746404dd4392eef74f77c34a456f052eec7c37de610298d72cb9c1b0fde93cf3ecd9988b77c96c8be582d9b37bd57d9883ecbe4a08c61e0bf8d863f3c24ae18316c830ee5",
    batchRef: "5d4da45b3f0d71498d677ad8c0f3372b82f9fe03748636147c149342f1ca3e93",
  },
};

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ProtocolError) return e.code;
    throw e;
  }
  return undefined;
};

describe("tracking id normalization (6.3)", () => {
  test.each<[string, string, string]>([
    ["metrc", "1a4ff0300000029000000123", "1A4FF0300000029000000123"],
    ["metrc", " 1A4F-F030 0000.0290 ", "1A4FF03000000290"],
    ["biotrack", "ab_12/34", "AB1234"],
    // A cotton bale's Permanent Bale Identification number, as printed with spaces or dashes.
    ["pbi", "23012 3456789", "230123456789"],
    ["pbi", "23-012-3456789", "230123456789"],
    ["lot", "HEMP-9|LOT-42", "HEMP9|LOT42"],
    ["lot", "hemp 9 | lot 42", "HEMP9|LOT42"],
    // NFKC folds full-width forms to ASCII, including the full-width vertical line.
    ["lot", `${String.fromCodePoint(0xff28, 0xff25)}9${String.fromCodePoint(0xff5c)}L1`, "HE9|L1"],
  ])("%s %j normalizes to %s", (scheme, id, expected) => {
    expect(normalizeTrackingId(scheme as Tracking["scheme"], id)).toBe(expected);
  });

  test.each<[string, string, string]>([
    ["metrc", `1A4F${String.fromCodePoint(0xe9)}`, "non-ASCII after NFKC"],
    ["metrc", `AB${String.fromCodePoint(0x416)}`, "Cyrillic"],
    ["metrc", "AB|12", "| outside the lot scheme"],
    ["other", "A|B", "| outside the lot scheme"],
    ["metrc", " - . ", "nothing left"],
    ["lot", "HEMP9LOT42", "lot without |"],
    ["lot", "A|B|C", "lot with two |"],
    ["lot", "|LOT42", "lot with empty producer"],
    ["lot", "HEMP9|--", "lot with empty lot number"],
    ["pbi", "12345678901", "a pbi id with eleven digits"],
    ["pbi", "1234567890123", "a pbi id with thirteen digits"],
    ["pbi", "23012A456789", "a pbi id with a letter"],
    ["pbi", "23012|456789", "a pbi id with |"],
  ])("%s %j is rejected (%s)", (scheme, id) => {
    expect(code(() => normalizeTrackingId(scheme as Tracking["scheme"], id))).toBe(
      "tracking.invalid",
    );
  });
});

describe("batch reference construction (6.3)", () => {
  test("message bytes", () => {
    expect(bytesToHex(batchRefMessage(lot))).toBe(REF.lot.message);
    expect(bytesToHex(batchRefMessage(metrc))).toBe(REF.metrc.message);
  });

  test("public key of the fixed test key", () => {
    expect(vrfPublicKey(SK)).toBe(PK);
  });

  test("sigma and batchRef match the independent reference (py_ecc)", () => {
    expect(signBatchRef(SK, lot)).toEqual({ sigma: REF.lot.sigma, batchRef: REF.lot.batchRef });
    expect(signBatchRef(SK, metrc)).toEqual({
      sigma: REF.metrc.sigma,
      batchRef: REF.metrc.batchRef,
    });
    expect(batchRefFromSigma(REF.lot.sigma)).toBe(REF.lot.batchRef);
  });

  test("ids that normalize the same give the same reference", () => {
    const a = signBatchRef(SK, lot);
    const b = signBatchRef(SK, { ...lot, id: "hemp 9 | lot 42" });
    expect(b).toEqual(a);
  });

  test("property: deterministic, and different keys give different references", () => {
    const id = fc.stringMatching(/^[A-Z0-9]{1,12}$/);
    fc.assert(
      fc.property(id, id, (x, y) => {
        const rx = signBatchRef(SK, { scheme: "metrc", jurisdiction: "US-CA", id: x });
        expect(signBatchRef(SK, { scheme: "metrc", jurisdiction: "US-CA", id: x })).toEqual(rx);
        const ry = signBatchRef(SK, { scheme: "metrc", jurisdiction: "US-CA", id: y });
        expect(rx.batchRef === ry.batchRef).toBe(x === y);
      }),
      { numRuns: 25 },
    );
  });

  test("scheme and jurisdiction are part of the key", () => {
    const base = signBatchRef(SK, metrc).batchRef;
    expect(signBatchRef(SK, { ...metrc, scheme: "biotrack" }).batchRef).not.toBe(base);
    expect(signBatchRef(SK, { ...metrc, jurisdiction: "US-CO" }).batchRef).not.toBe(base);
  });

  test("a secret key outside 1..r-1 is refused", () => {
    expect(code(() => signBatchRef(new Uint8Array(32), lot))).toBe("vrf.secret-key");
  });
});

describe("verifying a batch proof (6.3)", () => {
  test("a valid proof yields the batch reference", () => {
    expect(verifyBatchProof(PK, lot, REF.lot.sigma)).toEqual({
      ok: true,
      batchRef: REF.lot.batchRef,
    });
  });

  test("wrong tracking key, wrong public key, or altered sigma fails", () => {
    expect(verifyBatchProof(PK, metrc, REF.lot.sigma).ok).toBe(false);
    const other = vrfPublicKey(hexToBytes(`${"0".repeat(62)}07`));
    expect(verifyBatchProof(other, lot, REF.lot.sigma).ok).toBe(false);
    const tampered = `${REF.lot.sigma.slice(0, 100)}${REF.lot.sigma[100] === "0" ? "1" : "0"}${REF.lot.sigma.slice(101)}`;
    expect(verifyBatchProof(PK, lot, tampered).ok).toBe(false);
  });

  test("the identity point is rejected as public key and as signature", () => {
    const inf1 = `c0${"0".repeat(94)}`;
    const inf2 = `c0${"0".repeat(190)}`;
    expect(verifyBatchProof(inf1, lot, REF.lot.sigma)).toEqual({
      ok: false,
      reason: "public key is the identity point",
    });
    expect(verifyBatchProof(PK, lot, inf2)).toEqual({
      ok: false,
      reason: "signature is the identity point",
    });
  });

  test("points on the curve but outside the prime-order subgroup are rejected", () => {
    const { Fp, Fp2 } = bls12_381.fields;
    // G1: smallest x with x^3 + 4 a square. Almost every curve point is outside G1.
    let x = 1n;
    let y1: bigint | undefined;
    for (; y1 === undefined; x++) {
      try {
        y1 = Fp.sqrt(Fp.add(Fp.pow(x, 3n), 4n));
      } catch {}
    }
    x--;
    const p1 = bls12_381.G1.Point.fromAffine({ x, y: y1 });
    expect(p1.isTorsionFree()).toBe(false); // the test point really is outside the subgroup
    const enc1 = hexToBytes(x.toString(16).padStart(96, "0"));
    enc1[0] = (enc1[0] as number) | 0x80;
    expect(verifyBatchProof(bytesToHex(enc1), lot, REF.lot.sigma).ok).toBe(false);

    // G2: x = k + u, y^2 = x^3 + 4(1 + u).
    const b2 = Fp2.create({ c0: 4n, c1: 4n });
    let x2 = Fp2.create({ c0: 1n, c1: 1n });
    let y2: ReturnType<typeof Fp2.create> | undefined;
    for (let k = 1n; y2 === undefined; k++) {
      x2 = Fp2.create({ c0: k, c1: 1n });
      try {
        y2 = Fp2.sqrt(Fp2.add(Fp2.pow(x2, 3n), b2));
      } catch {}
    }
    const p2 = bls12_381.G2.Point.fromAffine({ x: x2, y: y2 });
    expect(p2.isTorsionFree()).toBe(false);
    const enc2 = hexToBytes(
      x2.c1.toString(16).padStart(96, "0") + x2.c0.toString(16).padStart(96, "0"),
    );
    enc2[0] = (enc2[0] as number) | 0x80;
    expect(verifyBatchProof(PK, lot, bytesToHex(enc2)).ok).toBe(false);
  });

  test("a non-canonical encoding of a valid signature is rejected", () => {
    // sigma is c1 (with flags) then c0, 48 bytes each. Writing c0 + p encodes the same point
    // but different bytes, and so a different batchRef: one batch would get two references.
    const p = bls12_381.fields.Fp.ORDER;
    const c0 = BigInt(`0x${REF.lot.sigma.slice(96)}`);
    const nonCanonical = REF.lot.sigma.slice(0, 96) + (c0 + p).toString(16).padStart(96, "0");
    expect(nonCanonical).toHaveLength(192);
    expect(verifyBatchProof(PK, lot, nonCanonical).ok).toBe(false);
  });

  test.each([
    ["short public key", PK.slice(2), REF.lot.sigma],
    ["uppercase public key", PK.toUpperCase(), REF.lot.sigma],
    ["short sigma", PK, REF.lot.sigma.slice(2)],
    ["uncompressed-flag sigma", PK, `0${REF.lot.sigma.slice(1)}`],
  ])("malformed input is a failure, not an exception: %s", (_, pk, sig) => {
    expect(verifyBatchProof(pk, lot, sig).ok).toBe(false);
  });

  test("a tracking id that does not normalize is a failure", () => {
    expect(verifyBatchProof(PK, { ...lot, id: "NOPIPE" }, REF.lot.sigma).ok).toBe(false);
  });
});

describe("trust policy for batch authorities (6.3)", () => {
  const own = { ...issuer };
  const state = { chainId: 8453, registry: issuer.registry, issuerId: 500 };
  const proofs = [
    { authority: own, keyId: "k1", sigma: fixtureSigma },
    { authority: state, keyId: "tx-1", sigma: fixtureSigma },
  ];

  test("the default policy accepts only the record's own issuer", () => {
    expect(acceptedBatchProofs(proofs, own, defaultTrustPolicy)).toEqual([proofs[0]]);
  });

  test("a widened policy (state mode) also accepts the state's authority", () => {
    const statePolicy: TrustPolicy = {
      acceptsBatchAuthority: (a, rec) =>
        defaultTrustPolicy.acceptsBatchAuthority(a, rec) ||
        (a.chainId === state.chainId && a.registry === state.registry && a.issuerId === 500),
    };
    expect(acceptedBatchProofs(proofs, own, statePolicy)).toEqual(proofs);
  });
});
