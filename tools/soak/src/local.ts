// A whole lab on this computer for a local soak run: a Hardhat chain mining a block every
// `blockSeconds` (Base makes one every 2 s), the registry, the API over HTTP, and the anchor
// worker on a real clock. Its API key and automatic publishing are set up as an operator would.
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp, createVrfKey, MemorySecretStore } from "@vcoa/api";
import { LocalKeySigner } from "@vcoa/chain";
import { apiKeys, createOrganization, FileStorage, openDatabase, organizations } from "@vcoa/db";
import { AnchorWorker } from "@vcoa/worker";
import { eq } from "drizzle-orm";
import { newApiKey, tokenHash } from "../../../apps/api/src/auth/tokens.ts";
import { startChain } from "../../../apps/worker/test/chain.ts";
import type { ChainRef } from "./events.ts";

export interface LocalLab {
  api: string;
  key: string;
  rpc: string;
  chain: ChainRef;
  stop(): Promise<void>;
}

export async function startLocalLab(
  o: { blockSeconds?: number; tickMs?: number; log?: (m: string) => void } = {},
): Promise<LocalLab> {
  const say = o.log ?? (() => {});
  say("Starting a local chain and deploying the registry...");
  const chain = await startChain();
  chain.port.finalized = undefined; // the local chain's head is final
  const signer = LocalKeySigner.random();
  const { issuerId } = await chain.issuer(signer, true);
  await chain.automine(false);
  await chain.call("evm_setIntervalMining", [(o.blockSeconds ?? 2) * 1000]);

  say("Setting up the lab: organization, VRF key, API key, automatic publishing...");
  const db = await openDatabase();
  const port = await new Promise<number>((resolve) => {
    const probe = serve({ fetch: () => new Response(), port: 0 }, (info) => {
      probe.close(() => resolve(info.port));
    });
  });
  const base = `http://localhost:${port}`;
  const orgId = await createOrganization(db, {
    slug: "soak-lab",
    name: "Soak Test Lab",
    chainId: chain.chainId,
    registry: chain.registry,
    issuerId,
    domain: "localhost",
    verifyBaseUrl: base,
    profile: "generic",
  });
  const secrets = new MemorySecretStore();
  await createVrfKey(db, secrets, orgId, "k1", new Date());
  await db.asSystem((tx) =>
    tx
      .update(organizations)
      .set({ settings: { autoPublish: true } })
      .where(eq(organizations.id, orgId)),
  );
  const key = newApiKey();
  await db.withOrg(orgId, (tx) =>
    tx.insert(apiKeys).values({
      id: randomUUID(),
      orgId,
      name: "soak test",
      keyHash: tokenHash(key),
      scopes: ["intake:write", "coa:write", "coa:publish", "read"],
      createdAt: new Date(),
    }),
  );

  const { app } = createApp({
    db,
    storage: new FileStorage(mkdtempSync(join(tmpdir(), "vcoa-soak-"))),
    secrets,
    config: { secureCookies: false, publicRateLimit: { max: 1_000_000, windowSeconds: 60 } },
  });
  const server = serve({ fetch: app.fetch, port });

  const worker = new AnchorWorker({
    db,
    chains: new Map([[chain.chainId, chain.port]]),
    signerFor: async () => signer,
    log: () => {},
  });
  let running = true;
  const loop = (async () => {
    while (running) {
      try {
        await worker.tick();
      } catch (e) {
        say(`worker: ${e instanceof Error ? e.message : String(e)}`);
      }
      await new Promise((r) => setTimeout(r, o.tickMs ?? 500));
    }
  })();

  return {
    api: base,
    key,
    rpc: chain.rpc,
    chain: { chainId: chain.chainId, registry: chain.registry, issuerId },
    stop: async () => {
      running = false;
      await loop;
      await new Promise<void>((r) => server.close(() => r()));
      chain.stop();
      await db.close();
    },
  };
}
