// The shared batch authority as a service (spec 14.1; plan P12.2): the key it signs with, the labs it
// answers, what it logs, and the lab's client that checks every answer.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  generateVrfKey,
  type IssuerRef,
  licensedLabs,
  normalizeTrackingId,
  signBatchRef,
  verifyBatchProof,
} from "@vcoa/core";
import { MemorySecretStore, organizations } from "@vcoa/db";
import { eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  type AuthorityLogEntry,
  batchAuthorityFromEnv,
  createBatchAuthorityService,
  httpBatchAuthority,
  issuerArg,
  keysToJson,
  licensedFromFile,
  mintLabToken,
  newAuthorityKeys,
  openSealedKeys,
  parseKeys,
  parseLabs,
  publicKeys,
  rotateAuthorityKeys,
  sealKeys,
} from "../src/index.ts";
import { intakeBody, makeEnv, signedIn } from "./helpers.ts";

const REG = `0x${"11".repeat(20)}` as const;
const issuer = (issuerId: number): IssuerRef => ({ chainId: 31337, registry: REG, issuerId });
const STATE = issuer(9);
const LOT = { scheme: "lot", jurisdiction: "US-TX", id: "hemp-9|lot 77" } as const;

function setup(extra: Partial<Parameters<typeof createBatchAuthorityService>[0]> = {}) {
  const k1 = generateVrfKey();
  const keys = [{ id: "k1", secretKey: k1.secretKey, status: "active" as const }];
  const a = mintLabToken();
  const b = mintLabToken();
  const log: AuthorityLogEntry[] = [];
  const clock = { t: 1_800_000_000 };
  const app = createBatchAuthorityService({
    authority: STATE,
    keys,
    labs: [
      { issuer: issuer(1), tokenSha256: a.tokenSha256 },
      { issuer: issuer(2), tokenSha256: b.tokenSha256 },
    ],
    now: () => clock.t,
    log: (e) => log.push(e),
    ...extra,
  });
  const ask = (token: string | undefined, body: unknown = LOT) =>
    app.request("/v1/proofs", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  return { app, ask, a, b, log, clock, k1, keys };
}

describe("the proof a licensed lab asks for", () => {
  test("is the one a lab with this key would make, and two labs get the same reference", async () => {
    const { ask, a, b, k1 } = setup();
    const r1 = await ask(a.token);
    const r2 = await ask(b.token, { ...LOT, id: "HEMP-9|LOT-77" }); // the same lot, written another way
    expect(r1.status).toBe(200);
    const one = (await r1.json()) as {
      authority: IssuerRef;
      keyId: string;
      sigma: string;
      batchRef: string;
    };
    const two = (await r2.json()) as typeof one;
    expect(one.authority).toEqual(STATE);
    expect(one.keyId).toBe("k1");
    expect(two.batchRef).toBe(one.batchRef);
    expect(two.sigma).toBe(one.sigma);
    const normalized = { ...LOT, id: normalizeTrackingId("lot", LOT.id) };
    expect(one).toMatchObject(signBatchRef(k1.secretKey, normalized));
    expect(verifyBatchProof(k1.publicKey, normalized, one.sigma)).toEqual({
      ok: true,
      batchRef: one.batchRef,
    });
  });

  test("a different lot has a different reference", async () => {
    const { ask, a } = setup();
    const x = (await (await ask(a.token)).json()) as { batchRef: string };
    const y = (await (await ask(a.token, { ...LOT, id: "HEMP-9|LOT-78" })).json()) as {
      batchRef: string;
    };
    expect(y.batchRef).not.toBe(x.batchRef);
  });
});

describe("access control", () => {
  test("no credential, a wrong one, or none of this service's: refused, and logged without it", async () => {
    const { ask, a, log } = setup();
    expect((await ask(undefined)).status).toBe(401);
    expect((await ask("vba_not-a-credential")).status).toBe(401);
    expect((await ask(`${a.token}x`)).status).toBe(401);
    expect(log.map((e) => e.outcome)).toEqual(["unauthorized", "unauthorized", "unauthorized"]);
    expect(JSON.stringify(log)).not.toContain(a.token);
  });

  test("a lab that is not licensed now is refused, and is again answered when it is", async () => {
    let licensed = true;
    const { ask, a, log } = setup({ isLicensed: () => licensed });
    expect((await ask(a.token)).status).toBe(200);
    licensed = false;
    expect((await ask(a.token)).status).toBe(403);
    licensed = true;
    expect((await ask(a.token)).status).toBe(200);
    expect(log.map((e) => e.outcome)).toEqual(["proved", "unlicensed", "proved"]);
  });

  test("a lab is limited to its minute's requests, and others are not held up by it", async () => {
    const { ask, a, b, clock } = setup({ perLabPerMinute: 2 });
    expect((await ask(a.token)).status).toBe(200);
    expect((await ask(a.token)).status).toBe(200);
    const limited = await ask(a.token);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect((await ask(b.token)).status).toBe(200);
    clock.t += 61;
    expect((await ask(a.token)).status).toBe(200);
  });

  test("a request that is not a tracking key is refused, and the log holds a hash, not the id", async () => {
    const { ask, a, log } = setup();
    expect((await ask(a.token, { scheme: "lot" })).status).toBe(400);
    expect((await ask(a.token, { ...LOT, id: "no-bar" })).status).toBe(400);
    expect((await ask(a.token, { ...LOT, extra: 1 })).status).toBe(400);
    await ask(a.token);
    const proved = log.find((e) => e.outcome === "proved");
    expect(proved).toMatchObject({ lab: 1, keyId: "k1" });
    expect(proved?.tracking).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(log)).not.toContain("HEMP");
  });
});

describe("licensed by the regulator's list", () => {
  test("a lab off the list is refused within a minute of the list changing, and a bad file licenses nobody", async () => {
    const dir = mkdtempSync(join(tmpdir(), "authority-"));
    const file = join(dir, "licensed.json");
    const write = (ids: number[]) =>
      writeFileSync(file, JSON.stringify(licensedLabs(STATE, 1, ids.map(issuer))));
    write([1]);
    const clock = { t: 1_800_000_000 };
    const licensed = licensedFromFile(
      async () => JSON.parse(readFileSync(file, "utf8")),
      () => clock.t,
      STATE,
    );
    const { ask, a, b } = setup({ isLicensed: licensed });
    expect((await ask(a.token)).status).toBe(200);
    expect((await ask(b.token)).status).toBe(403); // credentialed, but not on the list
    write([1, 2]);
    expect((await ask(b.token)).status).toBe(403); // the list is read again at most once a minute
    clock.t += 61;
    expect((await ask(b.token)).status).toBe(200);
    writeFileSync(file, "not json");
    clock.t += 61;
    expect((await ask(a.token)).status).toBe(403); // fails closed
    // A list that is another regulator's licenses nobody here.
    writeFileSync(file, JSON.stringify(licensedLabs(issuer(5), 1, [issuer(1)])));
    clock.t += 61;
    expect((await ask(a.token)).status).toBe(403);
  });
});

describe("the keys and credentials files", () => {
  const sk = "11".repeat(32);
  test("exactly one key is active, ids are distinct, and a lost or retired key never signs", async () => {
    expect(() => parseKeys({ keys: [{ id: "a", secretKey: sk, status: "retired" }] })).toThrow();
    expect(() =>
      parseKeys({
        keys: [
          { id: "a", secretKey: sk, status: "active" },
          { id: "b", secretKey: sk, status: "active" },
        ],
      }),
    ).toThrow();
    expect(() =>
      parseKeys({
        keys: [
          { id: "a", secretKey: sk, status: "active" },
          { id: "a", secretKey: sk, status: "retired" },
        ],
      }),
    ).toThrow();
    expect(() =>
      parseKeys({ keys: [{ id: "a", secretKey: "nothex", status: "active" }] }),
    ).toThrow();
    // Outside the curve's range (zero, or above the group order): refused when the file is read.
    expect(() =>
      parseKeys({ keys: [{ id: "a", secretKey: "00".repeat(32), status: "active" }] }),
    ).toThrow();
    expect(() =>
      parseKeys({ keys: [{ id: "a", secretKey: "ff".repeat(32), status: "active" }] }),
    ).toThrow();
    const keys = parseKeys({
      keys: [
        { id: "old", secretKey: "22".repeat(32), status: "lost" },
        { id: "new", secretKey: sk, status: "active" },
      ],
    });
    expect(Object.keys(publicKeys(keys))).toEqual(["old", "new"]);
    expect(() => createBatchAuthorityService({ authority: STATE, keys: [], labs: [] })).toThrow();
  });

  test("a credential is a long random token, and only its hash is kept", () => {
    const t = mintLabToken();
    expect(t.token).toMatch(/^vba_[A-Za-z0-9_-]{43}$/);
    expect(t.tokenSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(mintLabToken().token).not.toBe(t.token);
    expect(parseLabs({ labs: [{ issuer: issuer(1), tokenSha256: t.tokenSha256 }] })).toHaveLength(
      1,
    );
    expect(() => parseLabs({ labs: [{ issuer: issuer(1), tokenSha256: t.token }] })).toThrow();
  });

  test("an issuer on the command line", () => {
    expect(issuerArg(`31337:${REG.toUpperCase().replace("0X", "0x")}:9`)).toEqual(STATE);
    expect(() => issuerArg("nope")).toThrow();
  });
});

describe("key custody", () => {
  test("a new authority's keys are sealed, opened, and checked as a keys file is", async () => {
    const vault = new MemorySecretStore();
    const { keys, publicKey } = newAuthorityKeys("k1");
    const ref = await sealKeys(vault, "authority-keys-1", keys);
    expect(ref).toMatch(/authority-keys-1/);
    const opened = await openSealedKeys(vault, ref);
    expect(opened.map((k) => [k.id, k.status])).toEqual([["k1", "active"]]);
    expect(publicKeys(opened)["k1"]).toBe(publicKey);
    // A secret that is not a keys file is refused when it is opened, not at the first request.
    const bad = await vault.put("not-keys", new TextEncoder().encode('{"keys":[]}'));
    await expect(openSealedKeys(vault, bad)).rejects.toThrow();
  });

  test("a rotation makes a new key active and keeps the old one, retired, so its proofs still check", async () => {
    const vault = new MemorySecretStore();
    const first = newAuthorityKeys("k1");
    const next = rotateAuthorityKeys(first.keys, "k2");
    expect(next.keys.map((k) => [k.id, k.status])).toEqual([
      ["k1", "retired"],
      ["k2", "active"],
    ]);
    expect(publicKeys(next.keys)).toEqual({ k1: first.publicKey, k2: next.publicKey });
    expect(() => rotateAuthorityKeys(next.keys, "k2")).toThrow(/already/);
    // A service on the new keys signs with the new key; the retired one does not sign.
    const ref = await sealKeys(vault, "authority-keys-2", next.keys);
    const app = createBatchAuthorityService({
      authority: STATE,
      keys: await openSealedKeys(vault, ref),
      labs: [],
    });
    expect(app).toBeDefined();
    const lab = mintLabToken();
    const served = createBatchAuthorityService({
      authority: STATE,
      keys: next.keys,
      labs: [{ issuer: issuer(1), tokenSha256: lab.tokenSha256 }],
    });
    const r = await served.request("/v1/proofs", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${lab.token}` },
      body: JSON.stringify(LOT),
    });
    expect(((await r.json()) as { keyId: string }).keyId).toBe("k2");
  });

  test("the keys as JSON are what parseKeys reads, and a retired key never signs", () => {
    const { keys } = rotateAuthorityKeys(newAuthorityKeys("k1").keys, "k2");
    expect(parseKeys(JSON.parse(keysToJson(keys))).map((k) => k.status)).toEqual([
      "retired",
      "active",
    ]);
  });
});

describe("a lab's client", () => {
  const through = (app: {
    request: (u: string, i?: RequestInit) => Response | Promise<Response>;
  }) =>
    (async (url: string | URL | Request, init?: RequestInit) =>
      app.request(new URL(String(url)).pathname, init)) as typeof fetch;

  test("takes the proof, checks it under the authority's key, and hands back what a lab stores", async () => {
    const { app, a, keys } = setup();
    const client = httpBatchAuthority({
      authority: STATE,
      url: "https://authority.example",
      token: a.token,
      publicKeys: publicKeys(keys),
      fetch: through(app),
    });
    const tracking = { ...LOT, id: normalizeTrackingId("lot", LOT.id) };
    const proof = await client.prove(tracking);
    expect(proof).toMatchObject({ keyId: "k1" });
    expect(verifyBatchProof(publicKeys(keys)["k1"] as string, tracking, proof.sigma).ok).toBe(true);
  });

  test("does not take an answer it cannot check: the wrong key, an unknown key id, a wrong reference, a refusal", async () => {
    const { app, a, keys } = setup();
    const ask = (over: Partial<Parameters<typeof httpBatchAuthority>[0]>, f = through(app)) =>
      httpBatchAuthority({
        authority: STATE,
        url: "https://authority.example",
        token: a.token,
        publicKeys: publicKeys(keys),
        fetch: f,
        ...over,
      }).prove({ ...LOT, id: normalizeTrackingId("lot", LOT.id) });
    // The lab expects another key than the one the service signs with.
    await expect(ask({ publicKeys: { k1: generateVrfKey().publicKey } })).rejects.toThrow(
      /does not verify/,
    );
    await expect(ask({ publicKeys: {} })).rejects.toThrow(/unknown key/);
    // A service (or a man in the middle) that states a reference that is not its proof's.
    const lying: typeof fetch = async (u, i) => {
      const r = await through(app)(u, i);
      const body = (await r.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...body, batchRef: "ab".repeat(32) }), { status: 200 });
    };
    await expect(ask({}, lying)).rejects.toThrow(/not its proof's/);
    await expect(ask({ token: "vba_wrong" })).rejects.toThrow(/HTTP 401/);
    const junk: typeof fetch = async () =>
      new Response(JSON.stringify({ keyId: 1 }), { status: 200 });
    await expect(ask({}, junk)).rejects.toThrow(/malformed/);
  });

  test("only https, except for localhost", () => {
    const base = { authority: STATE, token: "t", publicKeys: {} };
    expect(() => httpBatchAuthority({ ...base, url: "http://authority.example" })).toThrow();
    expect(() => httpBatchAuthority({ ...base, url: "https://authority.example" })).not.toThrow();
    expect(() => httpBatchAuthority({ ...base, url: "http://localhost:8788" })).not.toThrow();
  });
});

describe("a lab's configuration", () => {
  const keys = { k1: generateVrfKey().publicKey };
  const env = {
    BATCH_AUTHORITY_URL: "https://authority.example",
    BATCH_AUTHORITY_TOKEN: "vba_x",
    BATCH_AUTHORITY_ISSUER: `31337:${REG}:9`,
    BATCH_AUTHORITY_KEYS: JSON.stringify(keys),
  };
  test("no URL means the lab keeps its own keys; a URL needs the rest; all of it makes the client", () => {
    expect(batchAuthorityFromEnv({})).toBeUndefined();
    expect(() => batchAuthorityFromEnv({ BATCH_AUTHORITY_URL: env.BATCH_AUTHORITY_URL })).toThrow(
      /needs/,
    );
    expect(batchAuthorityFromEnv(env)?.authority).toEqual(STATE);
    expect(() =>
      batchAuthorityFromEnv({ ...env, BATCH_AUTHORITY_URL: "http://authority.example" }),
    ).toThrow(/https/);
  });
});

describe("the issuer metadata", () => {
  test("is served byte for byte, or 404 when none is configured", async () => {
    const bytes = new TextEncoder().encode('{"name":"State"}');
    const { app } = setup({ metadata: bytes });
    const r = await app.request("/.well-known/coa-issuer.json");
    expect(r.status).toBe(200);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(bytes);
    expect((await setup().app.request("/.well-known/coa-issuer.json")).status).toBe(404);
  });
});

describe("labs that take their references from the service over the network", () => {
  const through = (app: {
    request: (u: string, i?: RequestInit) => Response | Promise<Response>;
  }) =>
    (async (url: string | URL | Request, init?: RequestInit) =>
      app.request(new URL(String(url)).pathname, init)) as typeof fetch;
  const useAuthority = (env: Awaited<ReturnType<typeof makeEnv>>, orgId: string) =>
    env.db.asSystem((tx) =>
      tx
        .update(organizations)
        .set({
          settings: sql`${organizations.settings} || '{"sharedBatchAuthority": true}'::jsonb`,
        })
        .where(eq(organizations.id, orgId)),
    );

  test("a licensed lab gets the reference the service gives every lab; a lab it refuses gets no reference, and no intake", async () => {
    const { a, b, keys } = setup();
    const c = mintLabToken();
    const service = createBatchAuthorityService({
      authority: STATE,
      keys,
      labs: [
        { issuer: issuer(1), tokenSha256: a.tokenSha256 },
        { issuer: issuer(2), tokenSha256: b.tokenSha256 },
        { issuer: issuer(3), tokenSha256: c.tokenSha256 },
      ],
      isLicensed: (i) => i.issuerId !== 3,
    });
    const client = (token: string) =>
      httpBatchAuthority({
        authority: STATE,
        url: "https://authority.example",
        token,
        publicKeys: publicKeys(keys),
        fetch: through(service),
      });
    const envA = await makeEnv({ batchAuthority: client(a.token) });
    await useAuthority(envA, envA.orgId);
    const at = async (org: { orgId: string; slug: string }, email: string, id: string) => {
      const rx = await signedIn(envA, email, ["receiver"], org);
      return rx.post(
        "/api/v1/intakes",
        intakeBody({}, { labSampleId: `S-${email}`, tracking: { ...LOT, id } }),
      );
    };
    // The service answers each credential as its lab; lab B's client is what lab B's API would hold.
    const first = await at({ orgId: envA.orgId, slug: envA.slug }, "a@lab.example", LOT.id);
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    const expected = (
      await client(b.token).prove({ ...LOT, id: normalizeTrackingId("lot", LOT.id) })
    ).batchRef;
    expect(first.json.batchRef).toBe(expected);

    // A lab the regulator does not license is refused by the service, so its intake fails whole.
    const refused = await makeEnv({ batchAuthority: client(c.token) });
    await useAuthority(refused, refused.orgId);
    const rx = await signedIn(refused, "rx@lab.example", ["receiver"]);
    const r = await rx.post("/api/v1/intakes", intakeBody());
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.json)).toContain("HTTP 403");
  });
});
