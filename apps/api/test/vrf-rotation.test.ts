// VRF key rotation and loss (spec 6.3, 10.2; plan P7.2). Replacing the key makes a new one that
// waits while the old one keeps signing, until the issuer document listing it is active; from then
// on new tracking keys use it, and every bundle carries a proof under every key that is not lost.
// Declaring a key lost takes effect at once, with a replacement if it was in use, and the document
// prepared with it says so. Both are audited.
import { type Tracking, verifyBatchProof } from "@vcoa/core";
import { auditLog, vrfKeys } from "@vcoa/db";
import { asc } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { batchProofs, freshKeyId, resolveBatchRef } from "../src/index.ts";
import { type Client, type Env, makeEnv, signedIn } from "./helpers.ts";

const ISSUER = { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 1 };
const T1: Tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-1" };
const T2: Tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-2" };
const T3: Tracking = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-3" };

const labDetails = {
  name: "Demo Lab LLC",
  licenses: [],
  accreditations: [],
  contact: { email: "qa@demolab.example" },
};

const resolve = (env: Env, t: Tracking) =>
  env.db.withOrg(env.orgId, (tx) =>
    resolveBatchRef(tx, env.secrets, env.orgId, t, env.clock.now()),
  );

const statuses = async (env: Env) =>
  Object.fromEntries(
    (
      await env.db.withOrg(env.orgId, (tx) =>
        tx.select().from(vrfKeys).orderBy(asc(vrfKeys.validFrom)),
      )
    ).map((k) => [k.keyId, k.status]),
  );

/** Each proof a bundle would carry, and the key whose proof gives the on-chain reference. */
async function proved(env: Env, t: Tracking, ref: string) {
  const proofs = await env.db.withOrg(env.orgId, (tx) =>
    batchProofs(tx, env.secrets, env.orgId, ISSUER, ref),
  );
  const keys = Object.fromEntries(
    (await env.db.withOrg(env.orgId, (tx) => tx.select().from(vrfKeys))).map((k) => [
      k.keyId,
      k.publicKey,
    ]),
  );
  const derived = proofs.map((p) => ({
    keyId: p.keyId,
    result: verifyBatchProof(keys[p.keyId] as string, t, p.sigma),
  }));
  expect(derived.every((d) => d.result.ok)).toBe(true);
  return {
    keyIds: proofs.map((p) => p.keyId),
    onChainBy: derived.filter((d) => d.result.ok && d.result.batchRef === ref).map((d) => d.keyId),
  };
}

/** An admin, and the lab's details published as the active document. */
async function published(env: Env): Promise<Client> {
  const admin = await signedIn(env, "admin@lab.example", ["admin"]);
  expect((await admin.req("PUT", "/api/v1/settings/issuer-metadata", labDetails)).status).toBe(200);
  expect((await admin.post("/api/v1/settings/issuer-metadata/activate")).status).toBe(200);
  return admin;
}

const keyStatuses = (doc: unknown) =>
  Object.fromEntries(
    (doc as { vrfKeys: { id: string; status: string }[] }).vrfKeys.map((k) => [k.id, k.status]),
  );

describe("key ids", () => {
  test("a new key is named for the day, numbered when the day's name is taken", () => {
    const day = new Date("2026-11-11T15:00:00Z");
    expect(freshKeyId(["k1"], day)).toBe("vrf-20261111");
    expect(freshKeyId(["k1", "vrf-20261111", "vrf-20261111-2"], day)).toBe("vrf-20261111-3");
  });
});

describe("replacing the key in use", () => {
  test("the new key waits while the old one signs; once the document is active, it signs", async () => {
    const env = await makeEnv();
    const admin = await published(env);
    const ref1 = await resolve(env, T1);

    const r = await admin.post("/api/v1/settings/vrf-keys/rotate");
    expect(r.status).toBe(200);
    const k2 = r.json.keyId as string;
    expect(k2).toMatch(/^vrf-\d{8}$/);
    expect(r.json.replaces).toBe("k1");
    // The prepared document says what becomes true when the chain has it.
    expect(keyStatuses(r.json.prepared.document)).toEqual({ k1: "retired", [k2]: "active" });
    expect(r.json.prepared.transaction).toMatchObject({ to: ISSUER.registry });
    expect(await statuses(env)).toEqual({ k1: "active", [k2]: "pending" });
    const listed = (await admin.get("/api/v1/settings/vrf-keys")).json.keys;
    expect(listed.map((k: { keyId: string; published: string | null }) => k.published)).toEqual([
      "active",
      null,
    ]);

    // Until then the old key makes new references; bundles already prove under both.
    const ref2 = await resolve(env, T2);
    expect(await proved(env, T2, ref2)).toEqual({ keyIds: [k2, "k1"].sort(), onChainBy: ["k1"] });
    // A second replacement waits for the first.
    expect((await admin.post("/api/v1/settings/vrf-keys/rotate")).status).toBe(409);

    // The admin sets the document on-chain; it becomes active, and so does the key.
    expect((await admin.post("/api/v1/settings/issuer-metadata/activate")).status).toBe(200);
    expect(await statuses(env)).toEqual({ k1: "retired", [k2]: "active" });
    const ref3 = await resolve(env, T3);
    expect(await proved(env, T3, ref3)).toEqual({ keyIds: [k2, "k1"].sort(), onChainBy: [k2] });
    // Earlier batches keep their reference, now proved under both keys.
    expect(await resolve(env, T1)).toBe(ref1);
    expect((await proved(env, T1, ref1)).onChainBy).toEqual(["k1"]);

    const actions = (
      await env.db.withOrg(env.orgId, (tx) => tx.select().from(auditLog).orderBy(asc(auditLog.seq)))
    ).map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(["vrf-key.rotate", "settings.issuer-metadata.prepare"]),
    );
  });

  test("a lab with no document yet: the key waits, and the first document lists it", async () => {
    const env = await makeEnv();
    const admin = await signedIn(env, "admin@lab.example", ["admin"]);
    const r = await admin.post("/api/v1/settings/vrf-keys/rotate");
    expect(r.status).toBe(200);
    expect(r.json.prepared).toBeNull();
    const first = await admin.req("PUT", "/api/v1/settings/issuer-metadata", labDetails);
    expect(keyStatuses(first.json.document)).toEqual({ k1: "retired", [r.json.keyId]: "active" });
  });
});

describe("declaring a key lost", () => {
  test("the key in use: a replacement signs at once, and the document says lost", async () => {
    const env = await makeEnv();
    const admin = await published(env);
    const ref1 = await resolve(env, T1);

    const wrong = await admin.post("/api/v1/settings/vrf-keys/k1/lost", { confirm: "k2" });
    expect(wrong.status).toBe(400);
    const r = await admin.post("/api/v1/settings/vrf-keys/k1/lost", { confirm: "k1" });
    expect(r.status).toBe(200);
    const k2 = r.json.replacement as string;
    expect(await statuses(env)).toEqual({ k1: "lost", [k2]: "active" });
    const doc = r.json.prepared.document as {
      vrfKeys: { id: string; status: string; lostAt?: string }[];
    };
    expect(keyStatuses(doc)).toEqual({ k1: "lost", [k2]: "active" });
    expect(doc.vrfKeys[0]?.lostAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    // New batches use the replacement; an old batch keeps its lost key's stored proof.
    const ref2 = await resolve(env, T2);
    expect(await proved(env, T2, ref2)).toEqual({ keyIds: [k2], onChainBy: [k2] });
    expect(await proved(env, T1, ref1)).toEqual({ keyIds: [k2, "k1"].sort(), onChainBy: ["k1"] });

    expect((await admin.post("/api/v1/settings/vrf-keys/k1/lost", { confirm: "k1" })).status).toBe(
      409,
    );
    expect((await admin.post("/api/v1/settings/vrf-keys/k9/lost", { confirm: "k9" })).status).toBe(
      404,
    );
    // A lost key has no backup to make.
    const backup = await admin.post("/api/v1/settings/vrf-keys/k1/backup", {
      passphrase: "a long passphrase",
    });
    expect(backup.status).toBe(400);
  });

  test("the key in use while a replacement waits: the waiting key takes over", async () => {
    const env = await makeEnv();
    const admin = await published(env);
    const k2 = (await admin.post("/api/v1/settings/vrf-keys/rotate")).json.keyId as string;
    const r = await admin.post("/api/v1/settings/vrf-keys/k1/lost", { confirm: "k1" });
    expect(r.json.replacement).toBe(k2);
    expect(await statuses(env)).toEqual({ k1: "lost", [k2]: "active" });
    expect(keyStatuses(r.json.prepared.document)).toEqual({ k1: "lost", [k2]: "active" });
  });

  test("a retired key: nothing else changes", async () => {
    const env = await makeEnv();
    const admin = await published(env);
    const k2 = (await admin.post("/api/v1/settings/vrf-keys/rotate")).json.keyId as string;
    await admin.post("/api/v1/settings/issuer-metadata/activate");
    const r = await admin.post("/api/v1/settings/vrf-keys/k1/lost", { confirm: "k1" });
    expect(r.json.replacement).toBeUndefined();
    expect(await statuses(env)).toEqual({ k1: "lost", [k2]: "active" });
  });

  test("an activated document never makes a lost key active again", async () => {
    const env = await makeEnv();
    const admin = await published(env);
    // A document prepared with k1 active, still waiting for the chain...
    await admin.req("PUT", "/api/v1/settings/issuer-metadata", { ...labDetails, name: "Renamed" });
    // ...then k1 is lost, which prepares a newer document; the older one is replaced.
    const r = await admin.post("/api/v1/settings/vrf-keys/k1/lost", { confirm: "k1" });
    expect(r.json.prepared.document.name).toBe("Renamed");
    await admin.post("/api/v1/settings/issuer-metadata/activate");
    expect(await statuses(env)).toEqual({ k1: "lost", [r.json.replacement]: "active" });
  });
});
