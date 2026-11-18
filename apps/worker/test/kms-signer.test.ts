// The production signer (spec 10.2; plans P8.1, P8.2), tested against stand-ins for the two key
// services, each backed by a throwaway key that never leaves the test: AWS KMS, as an HTTP server
// speaking its JSON protocol so the real AWS SDK client runs end to end; and Azure Key Vault, as an
// HTTP server answering its REST API. Neither returns a recovery id, and either may return a high
// s; the stand-ins do both.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { KMSClient } from "@aws-sdk/client-kms";
import { LocalKeySigner, type Signer } from "@vcoa/chain";
import {
  createOrganization,
  MemorySecretStore,
  openDatabase,
  signers as signersTable,
} from "@vcoa/db";
import { eq } from "drizzle-orm";
import {
  bytesToHex,
  type Hex,
  hexToBytes,
  keccak256,
  parseTransaction,
  serializeTransaction,
  type TransactionSerializable,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  awsKms,
  azureKeyVault,
  type KeyService,
  KmsSigner,
  orgSigners,
  parseDerSignature,
  pointFromSpki,
  registerKmsSigner,
} from "../src/index.ts";
import { type LocalChain, startChain } from "./chain.ts";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SPKI = "3056301006072a8648ce3d020106052b8104000a034200";
const ARN = "arn:aws:kms:us-east-1:000000000000:key/11111111-2222-3333-4444-555555555555";

const derInt = (x: bigint) => {
  let h = x.toString(16);
  if (h.length % 2) h = `0${h}`;
  if (Number.parseInt(h.slice(0, 2), 16) & 0x80) h = `00${h}`;
  return `02${(h.length / 2).toString(16).padStart(2, "0")}${h}`;
};
const derSignature = (r: bigint, s: bigint) => {
  const body = `${derInt(r)}${derInt(s)}`;
  return hexToBytes(`0x30${(body.length / 2).toString(16).padStart(2, "0")}${body}`);
};

/** The stand-in's behaviour, changed by tests. */
interface Behaviour {
  keys: Map<string, Hex>;
  keySpec?: string;
  highS?: boolean;
  /** Sign with this key instead of the one asked for. */
  signWith?: Hex;
  /** Every digest it was asked to sign. */
  digests: string[];
}

function fakeKms(b: Behaviour): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const reply = (status: number, body: unknown) =>
        res
          .writeHead(status, { "content-type": "application/x-amz-json-1.1" })
          .end(JSON.stringify(body));
      const target = String(req.headers["x-amz-target"] ?? "");
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<
        string,
        string
      >;
      const key = b.keys.get(input["KeyId"] ?? "");
      if (key === undefined) {
        return reply(400, { __type: "NotFoundException", message: "Key does not exist" });
      }
      if (target === "TrentService.GetPublicKey") {
        const point = privateKeyToAccount(key).publicKey.slice(2);
        return reply(200, {
          KeyId: input["KeyId"],
          KeySpec: b.keySpec ?? "ECC_SECG_P256K1",
          KeyUsage: "SIGN_VERIFY",
          PublicKey: Buffer.from(`${SPKI}${point}`, "hex").toString("base64"),
          SigningAlgorithms: ["ECDSA_SHA_256"],
        });
      }
      if (target === "TrentService.Sign") {
        if (input["MessageType"] !== "DIGEST" || input["SigningAlgorithm"] !== "ECDSA_SHA_256") {
          return reply(400, { __type: "ValidationException", message: "unsupported" });
        }
        const digest = bytesToHex(Buffer.from(input["Message"] ?? "", "base64"));
        b.digests.push(digest);
        const sig = await sign({ hash: digest, privateKey: b.signWith ?? key });
        const s = BigInt(sig.s);
        const der = derSignature(BigInt(sig.r), b.highS ? N - s : s);
        return reply(200, {
          KeyId: input["KeyId"],
          Signature: Buffer.from(der).toString("base64"),
          SigningAlgorithm: "ECDSA_SHA_256",
        });
      }
      return reply(400, { __type: "UnsupportedOperationException", message: target });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    ),
  );
}

const privateKey = generatePrivateKey();
const behaviour: Behaviour = { keys: new Map([[ARN, privateKey]]), digests: [] };
let kms: { server: Server; url: string };
let service: KeyService;
beforeAll(async () => {
  kms = await fakeKms(behaviour);
  service = awsKms(
    new KMSClient({
      region: "us-east-1",
      endpoint: kms.url,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    }),
  );
});
afterAll(() => kms?.server.close());

const reset = () => {
  delete behaviour.keySpec;
  delete behaviour.signWith;
  behaviour.highS = false;
  behaviour.digests.length = 0;
};

const eip1559: TransactionSerializable = {
  type: "eip1559",
  chainId: 8453,
  nonce: 7,
  to: `0x${"11".repeat(20)}`,
  data: "0x1234",
  gas: 210_000n,
  maxFeePerGas: 3_000_000_000n,
  maxPriorityFeePerGas: 1_000_000n,
  value: 0n,
};
const legacy: TransactionSerializable = {
  type: "legacy",
  chainId: 31337,
  nonce: 1,
  to: `0x${"22".repeat(20)}`,
  data: "0xabcd",
  gas: 100_000n,
  gasPrice: 2_000_000_000n,
  value: 0n,
};

describe("KmsSigner, through the AWS SDK", () => {
  test("its address comes from the key's public key", async () => {
    reset();
    const signer = await KmsSigner.create(service, ARN);
    expect(signer.address).toBe(privateKeyToAccount(privateKey).address.toLowerCase());
  });

  test("signs exactly as the key itself would, legacy and EIP-1559, with a high s or a low one", async () => {
    const local = new LocalKeySigner(privateKey);
    const signer = await KmsSigner.create(service, ARN);
    for (const highS of [false, true]) {
      for (const tx of [eip1559, legacy]) {
        reset();
        behaviour.highS = highS;
        const signed = await signer.signTransaction(tx);
        expect(signed).toBe(await local.signTransaction(tx));
        // The service was asked to sign the transaction's hash, and nothing else.
        expect(behaviour.digests).toEqual([keccak256(serializeTransaction(tx))]);
        const parsed = parseTransaction(signed);
        expect(BigInt(parsed.s as Hex) <= N / 2n).toBe(true);
      }
    }
  });

  test("refuses a key that is not secp256k1, and a public key that is not one", async () => {
    reset();
    behaviour.keySpec = "ECC_NIST_P256";
    await expect(KmsSigner.create(service, ARN)).rejects.toThrow(/not ECC_SECG_P256K1/);
    reset();
    const p256 = hexToBytes(
      `0x3059301306072a8648ce3d020106082a8648ce3d030107034200${"04".padEnd(130, "1")}`,
    );
    expect(() => pointFromSpki(p256)).toThrow(/not a secp256k1 public key/);
  });

  test("refuses a signature by another key, and one that is not DER", async () => {
    reset();
    const signer = await KmsSigner.create(service, ARN);
    behaviour.signWith = generatePrivateKey();
    await expect(signer.signTransaction(eip1559)).rejects.toThrow(/does not recover/);
    expect(() => parseDerSignature(hexToBytes("0x3006020101020100"))).toThrow(/out of range/);
    expect(() => parseDerSignature(hexToBytes("0x0102"))).toThrow(/not a DER/);
  });

  test("an unknown key fails with the service's error", async () => {
    reset();
    await expect(KmsSigner.create(service, "alias/missing")).rejects.toThrow(/does not exist/);
  });
});

describe("the organization's signer in the key service", () => {
  test("registered from the key; used for the organization; a key that does not match is refused", async () => {
    reset();
    const db = await openDatabase();
    const orgId = await createOrganization(
      db,
      {
        slug: "kms-lab",
        name: "KMS Lab",
        chainId: 8453,
        registry: `0x${"33".repeat(20)}`,
        issuerId: 1,
        domain: "verify.kmslab.example",
        verifyBaseUrl: "https://verify.kmslab.example",
      },
      new Date("2026-11-12T00:00:00Z"),
    );
    const { address } = await registerKmsSigner(db, service, orgId, 8453, ARN);
    expect(address).toBe(privateKeyToAccount(privateKey).address.toLowerCase());
    await expect(registerKmsSigner(db, service, orgId, 8453, ARN)).rejects.toThrow(
      /already active/,
    );
    const org = {
      id: orgId,
      slug: "kms-lab",
      chainId: 8453,
      registry: `0x${"33".repeat(20)}` as Hex,
      issuerId: 1,
      settings: {},
    };
    const signer = (await orgSigners(db, new MemorySecretStore(), service)(org)) as Signer;
    expect(signer).toBeInstanceOf(KmsSigner);
    expect(signer.address).toBe(address);
    await expect(orgSigners(db, new MemorySecretStore())(org)).rejects.toThrow(
      /needs the key service/,
    );

    // The row is pointed at another key: it signs nothing.
    const other = "arn:aws:kms:us-east-1:000000000000:key/other";
    behaviour.keys.set(other, generatePrivateKey());
    await db.withOrg(orgId, (tx) =>
      tx
        .update(signersTable)
        .set({ keyRef: `kms:${other}` })
        .where(eq(signersTable.orgId, orgId)),
    );
    await expect(orgSigners(db, new MemorySecretStore(), service)(org)).rejects.toThrow(
      /does not match its address/,
    );
  });
});

describe("on a real chain", () => {
  let chain: LocalChain;
  beforeAll(async () => {
    chain = await startChain();
  }, 120_000);
  afterAll(() => chain?.stop());

  // T9: the signing key lives in a key service, and only signs through it.
  test("a record signed by the key service is accepted by the registry", async () => {
    reset();
    const signer = await KmsSigner.create(service, ARN);
    const { issuerId } = await chain.issuer(signer);
    const recordHash = "cd".repeat(32);
    const { txHash } = await chain.writer(signer).record(issuerId, {
      kind: 1,
      purpose: 1,
      recordHash,
    });
    const tx = await chain.pub.getTransaction({ hash: txHash });
    expect(tx.from.toLowerCase()).toBe(signer.address);
    expect(behaviour.digests.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- Azure Key Vault

interface VaultBehaviour {
  /** Key name to private key; every key has version "v1". */
  keys: Map<string, Hex>;
  kty?: string;
  crv?: string;
  highS?: boolean;
  /** A kid on another host, which the signer must never send a token to. */
  foreignKid?: boolean;
  /** Every request: method, path, and authorization header. */
  seen: { method: string; path: string; auth: string }[];
}

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const be32 = (x: bigint) => hexToBytes(`0x${x.toString(16).padStart(64, "0")}`);

function fakeVault(b: VaultBehaviour): Promise<{ server: Server; url: string }> {
  let url = "";
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const u = new URL(req.url ?? "/", url);
      b.seen.push({
        method: req.method ?? "",
        path: u.pathname,
        auth: req.headers.authorization ?? "",
      });
      const reply = (status: number, body: unknown) =>
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.headers.authorization !== "Bearer test-token") {
        return reply(401, { error: { code: "Unauthorized", message: "no token" } });
      }
      if (u.searchParams.get("api-version") !== "7.5") {
        return reply(400, { error: { code: "BadParameter", message: "api-version" } });
      }
      const [, keys, name, version, op] = u.pathname.split("/");
      const key = keys === "keys" ? b.keys.get(name ?? "") : undefined;
      if (key === undefined) {
        return reply(404, {
          error: { code: "KeyNotFound", message: `A key with (name/id) ${name} was not found` },
        });
      }
      if (req.method === "GET" && op === undefined && (version === undefined || version === "v1")) {
        const point = privateKeyToAccount(key).publicKey.slice(4);
        return reply(200, {
          key: {
            kid: `${b.foreignKid ? "https://elsewhere.example" : url}/keys/${name}/v1`,
            kty: b.kty ?? "EC-HSM",
            crv: b.crv ?? "P-256K",
            key_ops: ["sign", "verify"],
            x: b64url(hexToBytes(`0x${point.slice(0, 64)}`)),
            y: b64url(hexToBytes(`0x${point.slice(64)}`)),
          },
        });
      }
      if (req.method === "POST" && version === "v1" && op === "sign") {
        const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          alg: string;
          value: string;
        };
        if (input.alg !== "ES256K")
          return reply(400, { error: { code: "BadParameter", message: "alg" } });
        const digest = bytesToHex(Buffer.from(input.value, "base64url"));
        const sig = await sign({ hash: digest, privateKey: key });
        const s = BigInt(sig.s);
        return reply(200, {
          kid: `${url}/keys/${name}/v1`,
          value: b64url(Uint8Array.from([...be32(BigInt(sig.r)), ...be32(b.highS ? N - s : s)])),
        });
      }
      return reply(400, { error: { code: "BadRequest", message: `${req.method} ${u.pathname}` } });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve({ server, url });
    }),
  );
}

describe("KmsSigner, through Azure Key Vault", () => {
  const vaultKey = generatePrivateKey();
  const vb: VaultBehaviour = { keys: new Map([["vcoa-signer", vaultKey]]), seen: [] };
  let vault: { server: Server; url: string };
  let kv: KeyService;
  beforeAll(async () => {
    vault = await fakeVault(vb);
    kv = azureKeyVault({ vaultUrl: vault.url, token: async () => "test-token" });
  });
  afterAll(() => vault?.server.close());
  const vreset = () => {
    delete vb.kty;
    delete vb.crv;
    vb.highS = false;
    vb.foreignKid = false;
    vb.seen.length = 0;
  };

  test("signs exactly as the key itself would, with the version it read first", async () => {
    vreset();
    const signer = await KmsSigner.create(kv, "vcoa-signer");
    expect(signer.address).toBe(privateKeyToAccount(vaultKey).address.toLowerCase());
    const local = new LocalKeySigner(vaultKey);
    for (const highS of [false, true]) {
      for (const tx of [eip1559, legacy]) {
        vb.highS = highS;
        expect(await signer.signTransaction(tx)).toBe(await local.signTransaction(tx));
      }
    }
    expect(vb.seen.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /keys/vcoa-signer",
      ...Array(4).fill("POST /keys/vcoa-signer/v1/sign"),
    ]);
    expect(vb.seen.every((r) => r.auth === "Bearer test-token")).toBe(true);
  });

  test("refuses a software key, another curve, a kid on another host, and plain http elsewhere", async () => {
    vreset();
    vb.kty = "EC";
    await expect(KmsSigner.create(kv, "vcoa-signer")).rejects.toThrow(/not an HSM-backed P-256K/);
    vreset();
    vb.crv = "P-256";
    await expect(KmsSigner.create(kv, "vcoa-signer")).rejects.toThrow(/not an HSM-backed P-256K/);
    vreset();
    vb.foreignKid = true;
    await expect(KmsSigner.create(kv, "vcoa-signer")).rejects.toThrow(/unusable key/);
    expect(() =>
      azureKeyVault({ vaultUrl: "http://vault.example", token: async () => "t" }),
    ).toThrow(/https/);
  });

  test("an unknown key fails with the vault's error", async () => {
    vreset();
    await expect(KmsSigner.create(kv, "missing")).rejects.toThrow(/KeyNotFound/);
  });

  test("on a real chain: a record signed through Key Vault is accepted by the registry", async () => {
    vreset();
    const chain = await startChain();
    try {
      const signer = await KmsSigner.create(kv, "vcoa-signer");
      const { issuerId } = await chain.issuer(signer);
      const { txHash } = await chain.writer(signer).record(issuerId, {
        kind: 1,
        purpose: 1,
        recordHash: "ef".repeat(32),
      });
      const tx = await chain.pub.getTransaction({ hash: txHash });
      expect(tx.from.toLowerCase()).toBe(signer.address);
    } finally {
      chain.stop();
    }
  }, 120_000);
});
