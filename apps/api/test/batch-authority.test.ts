// A shared batch authority (spec 14.1; plan P8.10): two labs that take their batch references from
// the jurisdiction's authority get the same reference for the same batch, which a lab with its own
// keys does not; the reference is fixed at first use; a bundle carries the authority's proof.
import { generateVrfKey, verifyBatchProof } from "@vcoa/core";
import { createOrganization, organizations } from "@vcoa/db";
import { eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { createVrfKey, localBatchAuthority } from "../src/index.ts";
import {
  coaFlow,
  type Env,
  intakeBody,
  makeEnv,
  publishIssuerMetadata,
  signedIn,
} from "./helpers.ts";

const STATE = { chainId: 31337, registry: `0x${"11".repeat(20)}`, issuerId: 9 };
const LOT = { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-77" };

async function useAuthority(env: Env, orgId: string) {
  await env.db.asSystem((tx) =>
    tx
      .update(organizations)
      .set({ settings: sql`${organizations.settings} || '{"sharedBatchAuthority": true}'::jsonb` })
      .where(eq(organizations.id, orgId)),
  );
}

describe("a shared batch authority", () => {
  test("two labs using it get one reference for one batch; a lab with its own keys does not", async () => {
    const key = generateVrfKey();
    const authority = localBatchAuthority(STATE, "state-k1", key.secretKey);
    const env = await makeEnv({ batchAuthority: authority });
    await useAuthority(env, env.orgId);
    const labB = await createOrganization(
      env.db,
      {
        slug: "lab-b",
        name: "Lab B",
        chainId: 31337,
        registry: `0x${"11".repeat(20)}`,
        issuerId: 2,
        domain: "verify.labb.example",
        verifyBaseUrl: "https://verify.labb.example",
      },
      env.clock.now(),
    );
    await useAuthority(env, labB);
    const labC = await createOrganization(
      env.db,
      {
        slug: "lab-c",
        name: "Lab C",
        chainId: 31337,
        registry: `0x${"11".repeat(20)}`,
        issuerId: 3,
        domain: "verify.labc.example",
        verifyBaseUrl: "https://verify.labc.example",
      },
      env.clock.now(),
    );
    await createVrfKey(env.db, env.secrets, labC, "k1", env.clock.now());

    const intakeAt = async (org: { orgId: string; slug: string }, email: string, id: string) => {
      const rx = await signedIn(env, email, ["receiver"], org);
      const r = await rx.post(
        "/api/v1/intakes",
        intakeBody({}, { labSampleId: `S-${email}`, tracking: { ...LOT, id } }),
      );
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json.batchRef as string;
    };
    const a = await intakeAt({ orgId: env.orgId, slug: env.slug }, "a@lab.example", LOT.id);
    // The same lot at lab B, typed differently: the same reference.
    const b = await intakeAt({ orgId: labB, slug: "lab-b" }, "b@lab.example", "hemp 9 | lot 77");
    const c = await intakeAt({ orgId: labC, slug: "lab-c" }, "c@lab.example", LOT.id);
    const expected = (await authority.prove({ ...LOT, id: "HEMP9|LOT77" } as never)).batchRef;
    expect(a).toBe(expected);
    expect(b).toBe(expected);
    expect(c).not.toBe(expected);
  });

  test("a COA's bundle carries the authority's proof, which verifies under its key", async () => {
    const key = generateVrfKey();
    const env = await makeEnv({
      batchAuthority: localBatchAuthority(STATE, "state-k1", key.secretKey),
    });
    await useAuthority(env, env.orgId);
    const { pub, coaId } = await coaFlow(env, "approved");
    await publishIssuerMetadata(env);
    const bundle = (await pub.get(`/api/v1/coas/${coaId}/bundle`)).json;
    expect(bundle.batch.proofs).toEqual([
      { authority: STATE, keyId: "state-k1", sigma: expect.stringMatching(/^[0-9a-f]{192}$/) },
    ]);
    const v = verifyBatchProof(
      key.publicKey,
      bundle.record.sample.tracking,
      bundle.batch.proofs[0].sigma,
    );
    expect(v).toMatchObject({ ok: true });
  });

  test("a lab set to use an authority, with none configured, is refused rather than signing alone", async () => {
    const env = await makeEnv();
    await useAuthority(env, env.orgId);
    const rx = await signedIn(env, "rx@lab.example", ["receiver"]);
    const r = await rx.post("/api/v1/intakes", intakeBody());
    expect(r.status).toBe(503);
  });
});
