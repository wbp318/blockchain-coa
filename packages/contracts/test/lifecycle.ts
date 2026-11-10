// The whole lifecycle on the Hardhat network (plan P2.8), end to end through the open-source
// stack: records built by core, written by the chain package's RegistryWriter through a
// Signer, read back through its MultiEndpointReader, and verified by core's verify(). After
// every step, the contract's effective status for every record must equal core's (P1.7).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { custom, type PublicClient, parseEther } from "viem";
import {
  LocalKeySigner,
  MultiEndpointReader,
  RegistryRevert,
  RegistryWriter,
} from "../../chain/src/index.ts";
import {
  type CoaRecord,
  EFFECTIVE,
  effectiveStatus,
  type IntakeRecord,
  type IssuerMetadata,
  KIND,
  type RegistrySnapshot,
  recordHash,
  sha256Hex,
  signBatchRef,
  type TrustConfig,
  utf8Encode,
  verify,
  vrfPublicKey,
} from "../../core/src/index.ts";
import { coaRecord, intakeRecord, issuerMetadata } from "../../core/test/fixtures.ts";
import { SK } from "../../core/test/world.ts";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("registry lifecycle through core and chain", async () => {
  it("issue, supersede, revoke, invalidate, re-attest, and leave one void", async () => {
    const conn = await network.create();
    const { viem, networkHelpers } = conn;
    const reg = await viem.deployContract("CoaRegistry");
    const pub = (await viem.getPublicClient()) as unknown as PublicClient;
    const [funder] = await viem.getWalletClients();
    if (funder === undefined) throw new Error("no account");
    const chain = pub.chain;
    if (chain === undefined) throw new Error("no chain");
    const transport = custom(conn.provider);

    const admin = LocalKeySigner.random();
    const s1 = LocalKeySigner.random();
    const s2 = LocalKeySigner.random();
    for (const a of [admin, s1, s2]) {
      await pub.waitForTransactionReceipt({
        hash: await funder.sendTransaction({ to: a.address, value: parseEther("1") }),
      });
    }
    const writer = (signer: LocalKeySigner) =>
      new RegistryWriter({
        publicClient: pub,
        transport,
        chain,
        registry: reg.address.toLowerCase(),
        signer,
      });

    // Two endpoints on the same chain: they must agree, and do.
    const reader = new MultiEndpointReader({ endpoints: { [chain.id]: [pub, pub] } });
    const issuer = { chainId: chain.id, registry: reg.address.toLowerCase(), issuerId: 1 };
    const metadata = clone(issuerMetadata()) as IssuerMetadata;
    metadata.registries = [
      { chainId: chain.id, address: issuer.registry, issuerId: 1, role: "records", fromBlock: 0 },
    ];
    (metadata.vrfKeys[0] as { publicKey: string }).publicKey = vrfPublicKey(SK);

    await writer(admin).registerIssuer(recordHash(metadata), "");
    await writer(admin).setSigner(1, s1.address);

    // Build an intake and a COA with core, record them as s1.
    const tracking = { scheme: "lot" as const, jurisdiction: "US-TX", id: "HEMP-9|LOT-42" };
    const { sigma, batchRef } = signBatchRef(SK, tracking);
    const now = async () => Number((await pub.getBlock()).timestamp);
    const iso = (t: number) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

    const intake = { ...clone(intakeRecord()), issuer } as IntakeRecord;
    intake.receivedAt = iso(await now());
    const intakeHash = recordHash(intake);
    await writer(s1).record(1, { kind: KIND.Intake, purpose: 1, recordHash: intakeHash, batchRef });

    const makeCoa = async (
      name: string,
      file: Uint8Array,
      supersedes?: { record: CoaRecord; hash: string },
    ) => {
      const c = { ...clone(coaRecord()), issuer } as CoaRecord;
      c.report.number = name;
      c.report.issuedAt = iso(await now());
      c.sample.receivedAt = intake.receivedAt;
      c.sample.intake = { recordHash: intakeHash };
      c.file = { ...c.file, sha256: sha256Hex(file), size: file.length };
      if (supersedes) {
        c.coaId = name === "R-2" ? "0ABCDEFGHJKMNPQRSTVWXYZ012" : "1ABCDEFGHJKMNPQRSTVWXYZ012";
        c.report.revision = supersedes.record.report.revision + 1;
        c.report.supersedes = {
          recordHash: supersedes.hash,
          coaId: supersedes.record.coaId,
          reasonCode: "minor-correction",
          reason: "Corrected the client address.",
        };
      }
      return { record: c, hash: recordHash(c), file };
    };
    const record = (signer: LocalKeySigner, c: Awaited<ReturnType<typeof makeCoa>>) =>
      writer(signer).record(1, {
        kind: KIND.Coa,
        purpose: 1,
        recordHash: c.hash,
        batchRef,
        fileHash: c.record.file.sha256,
        supersedes: c.record.report.supersedes?.recordHash,
      });

    const coa1 = await makeCoa("R-1", utf8Encode("%PDF original"));
    await record(s1, coa1);

    const all = [intakeHash, coa1.hash];
    const trust: TrustConfig = { issuer, resolvedFromDomain: false };
    const bundle = (c: Awaited<ReturnType<typeof makeCoa>>) => ({
      type: "coa-bundle",
      v: 1,
      record: c.record,
      recordHash: c.hash,
      batch: { proofs: [{ authority: issuer, keyId: "k1", sigma }] },
      issuerMetadata: metadata,
    });
    const verdictOf = async (c: Awaited<ReturnType<typeof makeCoa>>) =>
      (
        await verify({ mode: "bundle", bundle: bundle(c), file: c.file }, trust, {
          chain: reader,
          now: () => 0,
        })
      ).verdict;

    /** The contract's effective status equals core's recomputation, for every record. */
    const assertEffectiveAgrees = async () => {
      const snap: RegistrySnapshot = await reader.snapshot(chain.id, issuer.registry);
      for (const h of all) {
        const view = await snap.getRecord(1, h);
        assert.ok(view, `record ${h} missing`);
        const signers = new Map<string, Awaited<ReturnType<RegistrySnapshot["getSigner"]>>>();
        for (const a of [view.record.signer, view.change.by, view.reattest.signer]) {
          signers.set(a, await snap.getSigner(1, a));
        }
        const core = effectiveStatus(
          { ...view.record, change: view.change, reattest: view.reattest },
          (a) => signers.get(a) ?? { validFrom: 0, validUntil: 0, invalidFrom: 0 },
        );
        assert.equal(view.effective, core, `effective status of ${h}`);
      }
    };

    assert.equal(await verdictOf(coa1), "VALID");
    await assertEffectiveAgrees();

    // Supersede coa1 with coa2.
    await networkHelpers.time.increase(60);
    const coa2 = await makeCoa("R-2", utf8Encode("%PDF corrected"), coa1);
    await record(s1, coa2);
    all.push(coa2.hash);
    assert.equal(await verdictOf(coa1), "VALID_SUPERSEDED");
    assert.equal(await verdictOf(coa2), "VALID");
    await assertEffectiveAgrees();

    // A third COA (a retest) that the lab will later choose not to re-attest.
    await networkHelpers.time.increase(60);
    const coa3 = await makeCoa("R-3", utf8Encode("%PDF retest"));
    await record(s1, coa3);
    all.push(coa3.hash);

    // The contract's errors come back by name.
    await assert.rejects(
      record(s1, coa3).then(() =>
        writer(s1).record(1, {
          kind: KIND.Coa,
          purpose: 1,
          recordHash: "9".repeat(64),
          batchRef,
          fileHash: coa3.record.file.sha256,
        }),
      ),
      (e: unknown) => e instanceof RegistryRevert && e.errorName === "FileAlreadyRecorded",
    );

    // s1's key turns out to have been compromised from just before coa2. Everything it did
    // from then on is void: coa2, coa1's supersession, and coa3.
    await networkHelpers.time.increase(60);
    const snap0 = await reader.snapshot(chain.id, issuer.registry);
    const coa2At = (await snap0.getRecord(1, coa2.hash))?.record.recordedAt as number;
    await writer(admin).invalidateSigner(1, s1.address, coa2At);
    await assertEffectiveAgrees();
    const s = await reader.snapshot(chain.id, issuer.registry);
    assert.equal((await s.getRecord(1, coa2.hash))?.effective, EFFECTIVE.Void);
    assert.equal((await s.getRecord(1, coa3.hash))?.effective, EFFECTIVE.Void);
    assert.equal(
      (await s.getRecord(1, coa1.hash))?.effective,
      EFFECTIVE.Active,
      "supersession undone",
    );
    assert.equal(
      (await s.getRecord(1, intakeHash))?.effective,
      EFFECTIVE.Active,
      "made before the window",
    );
    // Void records stay in every index.
    assert.deepEqual(await s.batchRecords(1, batchRef), [
      intakeHash,
      coa1.hash,
      coa2.hash,
      coa3.hash,
    ]);
    assert.equal(await s.recordHashByFile(1, coa3.record.file.sha256), coa3.hash);
    assert.equal(await verdictOf(coa2), "INVALID");
    assert.equal(await verdictOf(coa1), "VALID");
    const byFile = await verify({ mode: "file", file: coa3.file }, trust, {
      chain: reader,
      now: () => 0,
    });
    assert.equal(byFile.verdict, "NOT_FOUND");

    // A new signer re-attests the genuine coa2; its supersession of coa1 is redone; coa2 keeps
    // its original recordedAt. The lab chooses not to re-attest coa3.
    await writer(admin).setSigner(1, s2.address);
    await networkHelpers.time.increase(60);
    await record(s2, coa2);
    await assertEffectiveAgrees();
    const s3 = await reader.snapshot(chain.id, issuer.registry);
    const v2 = await s3.getRecord(1, coa2.hash);
    assert.equal(v2?.effective, EFFECTIVE.Active);
    assert.equal(v2?.record.recordedAt, coa2At, "original time kept");
    assert.equal(v2?.reattest.signer, s2.address);
    assert.equal(
      (await s3.getRecord(1, coa1.hash))?.effective,
      EFFECTIVE.Superseded,
      "supersession redone",
    );
    assert.equal((await s3.getRecord(1, coa1.hash))?.change.by, s2.address);
    assert.equal(
      (await s3.getRecord(1, coa3.hash))?.effective,
      EFFECTIVE.Void,
      "left void, still visible",
    );
    assert.equal(await verdictOf(coa2), "VALID");
    assert.equal(await verdictOf(coa1), "VALID_SUPERSEDED");

    // The batch history shows all four, the unattested one marked void.
    const full = await verify({ mode: "bundle", bundle: bundle(coa2), file: coa2.file }, trust, {
      chain: reader,
      now: () => 0,
    });
    assert.deepEqual(
      full.history?.map((h) => h.status),
      ["active", "superseded", "active", "void"],
    );

    // Revoke coa2 as the admin.
    await writer(admin).revoke(1, coa2.hash, 1, "a".repeat(64));
    await assertEffectiveAgrees();
    assert.equal(await verdictOf(coa2), "REVOKED");
  });
});
