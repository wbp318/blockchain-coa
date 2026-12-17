// State mode (spec 14.1) in miniature: a state's batch authority, and two labs that record under its
// reference. Shared by the core and the CLI tests.
import {
  type BrandAck,
  brandAckHash,
  generateVrfKey,
  type IssuerRef,
  KIND,
  licensedLabs,
  licensedLabsHash,
  lotParties,
  lotPartiesHash,
  recordHash,
  sameIssuer,
  signBatchRef,
} from "../src/index.ts";
import { issuer } from "./fixtures.ts";
import { ADMIN, ISSUED, S1, S2, World } from "./world.ts";

export const STATE = { ...issuer, issuerId: 3 };
export const LAB_B = 2;
const stateKey = generateVrfKey();

/** Lab A (the world's issuer) and lab B each record a sample and a COA under the state's reference. */
export function twoLabs() {
  const w = new World();
  const { sigma, batchRef } = signBatchRef(stateKey.secretKey, w.tracking);
  for (const e of w.events) {
    if (e.body.name === "Recorded" && e.body.batchRef === w.batchRef) {
      (e.body as { batchRef: string }).batchRef = batchRef;
    }
  }
  const stateMd = {
    ...w.metadata,
    name: "Demo State Regulator",
    vrfKeys: [
      {
        id: "state-k1",
        alg: "bls12381-basic-v1" as const,
        publicKey: stateKey.publicKey,
        status: "active" as const,
        validFrom: "2026-11-01T00:00:00Z",
      },
    ],
  };
  w.push(
    {
      name: "IssuerRegistered",
      admin: ADMIN,
      metadataHash: recordHash(stateMd),
      metadataURI: "",
    },
    ISSUED - 20 * 86400,
    STATE.issuerId,
  );
  w.push(
    { name: "IssuerRegistered", admin: ADMIN, metadataHash: "cd".repeat(32), metadataURI: "" },
    ISSUED - 8 * 86400,
    LAB_B,
  );
  w.push(
    { name: "SignerSet", signer: S2, validFrom: ISSUED - 8 * 86400, validUntil: 0 },
    ISSUED - 8 * 86400,
    LAB_B,
  );
  const recordAtB = (h: string, kind: number, at: number) =>
    w.push(
      {
        name: "Recorded",
        recordHash: h,
        batchRef,
        kind,
        purpose: 3,
        fileHash: kind === KIND.Coa ? "ef".repeat(32) : "0".repeat(64),
        supersedes: "0".repeat(64),
        signer: S2,
      },
      at,
      LAB_B,
    );
  recordAtB("b1".repeat(32), KIND.Intake, ISSUED + 3600);
  recordAtB("b2".repeat(32), KIND.Coa, ISSUED + 7200);
  const bundle = w.bundle({
    batch: { proofs: [{ authority: STATE, keyId: "state-k1", sigma }] },
  });
  const deps = {
    ...w.deps(),
    authorityMetadata: async (a: typeof STATE) => (sameIssuer(a, STATE) ? stateMd : undefined),
  };
  return { w, bundle, deps, stateMd, batchRef };
}

/**
 * The state, as regulator, records a Statement vouching for its list of licensed labs (14.1), under
 * its own issuer and no lot; returns the document it would serve, and its hash.
 */
export function license(w: World, labs: IssuerRef[], at = ISSUED + 10_000, seq = 1) {
  if (!w.events.some((e) => e.issuerId === STATE.issuerId && e.body.name === "SignerSet")) {
    w.push(
      { name: "SignerSet", signer: S1, validFrom: ISSUED - 9 * 86400, validUntil: 0 },
      ISSUED - 9 * 86400,
      STATE.issuerId,
    );
  }
  const doc = licensedLabs(STATE, seq, labs);
  const hash = licensedLabsHash(doc);
  w.push(
    {
      name: "Recorded",
      recordHash: hash,
      batchRef: "0".repeat(64),
      kind: KIND.Statement,
      purpose: 0,
      fileHash: "0".repeat(64),
      supersedes: "0".repeat(64),
      signer: S1,
    },
    at,
    STATE.issuerId,
  );
  return { doc, hash };
}

/**
 * A brand (here, the state's issuer, standing for any issuer that is not the lab) records a
 * Statement for its acknowledgment of a COA (14.2); returns the hash.
 */
export function acknowledge(w: World, ack: BrandAck, at = ISSUED + 10_000) {
  if (!w.events.some((e) => e.issuerId === ack.brand.issuerId && e.body.name === "SignerSet")) {
    w.push(
      { name: "SignerSet", signer: S1, validFrom: ISSUED - 9 * 86400, validUntil: 0 },
      ISSUED - 9 * 86400,
      ack.brand.issuerId,
    );
  }
  const hash = brandAckHash(ack);
  w.push(
    {
      name: "Recorded",
      recordHash: hash,
      batchRef: "0".repeat(64),
      kind: KIND.Statement,
      purpose: 0,
      fileHash: "0".repeat(64),
      supersedes: "0".repeat(64),
      signer: S1,
    },
    at,
    ack.brand.issuerId,
  );
  return hash;
}

/**
 * The state records a Statement vouching for a list of the lot's parties, under the lot's
 * reference (14.1); returns the document the state would serve, and its hash.
 */
export function vouch(w: World, batchRef: string, parties: IssuerRef[], at = ISSUED + 10_000) {
  if (!w.events.some((e) => e.issuerId === STATE.issuerId && e.body.name === "SignerSet")) {
    w.push(
      { name: "SignerSet", signer: S1, validFrom: ISSUED - 9 * 86400, validUntil: 0 },
      ISSUED - 9 * 86400,
      STATE.issuerId,
    );
  }
  const doc = lotParties(STATE, batchRef, parties);
  const hash = lotPartiesHash(doc);
  w.push(
    {
      name: "Recorded",
      recordHash: hash,
      batchRef,
      kind: KIND.Statement,
      purpose: 0,
      fileHash: "0".repeat(64),
      supersedes: "0".repeat(64),
      signer: S1,
    },
    at,
    STATE.issuerId,
  );
  return { doc, hash };
}
