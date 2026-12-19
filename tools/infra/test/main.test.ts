// The staging template (plan P8.2), compiled, holds to what the spec requires of the deployment:
// the signing key is an HSM-backed secp256k1 key only the worker can use (10.2); stored files are
// versioned and locked against change (9.8); nothing is publicly readable, shared keys are off, and
// TLS is required; secrets reach the apps by Key Vault reference, never in an output; exactly one
// worker runs (9.3).
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { compile } from "./bicep.ts";

type Json = Record<string, unknown>;
interface Resource extends Json {
  type: string;
  name: string;
  properties?: Json;
  condition?: unknown;
  copy?: unknown;
  sku?: Json;
}

const ROLES = {
  keyVaultCryptoUser: "12338af0-0e69-4776-bea7-57ae8d297424",
  keyVaultSecretsUser: "4633458b-17de-408a-b874-0445c86b69e6",
  storageBlobDataContributor: "ba92f5b4-2d11-453d-a403-e96b0029c9fe",
};

let template: Json;
let warnings: string[];
let resources: Resource[];
beforeAll(async () => {
  ({ template, warnings } = await compile(
    fileURLToPath(new URL("../main.bicep", import.meta.url)),
  ));
  const r = template["resources"];
  // Symbolic-name templates (languageVersion 2.0) keep resources in an object.
  resources = (Array.isArray(r) ? r : Object.values(r as Json)) as Resource[];
}, 600_000);

const ofType = (type: string) => resources.filter((r) => r.type === type);
const one = (type: string) => {
  const found = ofType(type);
  expect(found, type).toHaveLength(1);
  return found[0] as Resource;
};
const text = (v: unknown) => JSON.stringify(v);

describe("the staging template", () => {
  test("compiles without a warning", () => {
    expect(warnings).toEqual([]);
  });

  test("its secrets are secure parameters, and no output carries one", () => {
    const params = template["parameters"] as Record<string, { type: string }>;
    for (const p of ["postgresAdminPassword", "secretsMasterKey", "workerChains", "verifierRpc"]) {
      expect(params[p]?.type, p).toBe("securestring");
    }
    const outputs = text(template["outputs"]);
    for (const p of ["postgresAdminPassword", "secretsMasterKey", "workerChains", "verifierRpc"]) {
      expect(outputs.includes(p), p).toBe(false);
    }
    expect(outputs.includes("listKeys")).toBe(false);
  });

  test("Key Vault: Premium, RBAC only, purge protection", () => {
    const vault = one("Microsoft.KeyVault/vaults");
    expect(vault.properties).toMatchObject({
      sku: { family: "A", name: "premium" },
      enableRbacAuthorization: true,
      enableSoftDelete: true,
      enablePurgeProtection: true,
    });
  });

  test("the signing keys are HSM-backed secp256k1 keys that only sign and verify", () => {
    const keys = one("Microsoft.KeyVault/vaults/keys");
    expect(keys.copy).toBeDefined();
    expect(keys.properties).toEqual({
      kty: "EC-HSM",
      curveName: "P-256K",
      keyOps: ["sign", "verify"],
    });
  });

  test("only the worker's identity may use a signing key; only the gateway's may write files", () => {
    const assignments = ofType("Microsoft.Authorization/roleAssignments");
    // The role's id, or the template's name for it (variables('roles').<name>).
    const withRole = (role: keyof typeof ROLES) =>
      assignments.filter((a) => {
        const p = text(a.properties);
        return p.includes(ROLES[role]) || p.includes(`.${role}`);
      });
    const crypto = withRole("keyVaultCryptoUser");
    expect(crypto).toHaveLength(1);
    expect(text(crypto[0]?.properties)).toMatch(/workerIdentity|id-worker/);
    expect(text(crypto[0]?.properties)).not.toMatch(/gatewayIdentity|id-gateway/);
    const writers = withRole("storageBlobDataContributor");
    expect(writers).toHaveLength(1);
    expect(text(writers[0]?.properties)).toMatch(/gatewayIdentity|id-gateway/);
  });

  test("storage: nothing public, no shared keys, TLS 1.2; versioned, every version locked", () => {
    expect(one("Microsoft.Storage/storageAccounts").properties).toMatchObject({
      minimumTlsVersion: "TLS1_2",
      supportsHttpsTrafficOnly: true,
      allowBlobPublicAccess: false,
      allowSharedKeyAccess: false,
    });
    expect(one("Microsoft.Storage/storageAccounts/blobServices").properties).toMatchObject({
      isVersioningEnabled: true,
    });
    expect(one("Microsoft.Storage/storageAccounts/blobServices/containers").properties).toEqual({
      publicAccess: "None",
      immutableStorageWithVersioning: { enabled: true },
    });
    expect(
      one("Microsoft.Storage/storageAccounts/blobServices/containers/immutabilityPolicies")
        .properties,
    ).toEqual({
      immutabilityPeriodSinceCreationInDays: "[parameters('retentionDays')]",
      allowProtectedAppendWrites: false,
    });
  });

  test("PostgreSQL 17, and a connection string that verifies the server's certificate", () => {
    const pg = one("Microsoft.DBforPostgreSQL/flexibleServers");
    expect(pg.properties).toMatchObject({ version: "17" });
    expect(pg.sku).toMatchObject({ tier: "Burstable" });
    const secrets = ofType("Microsoft.KeyVault/vaults/secrets");
    expect(text(secrets)).toContain("sslmode=verify-full");
  });

  test("the gateway: HTTPS ingress, health probes, secrets by Key Vault reference", () => {
    const apps = ofType("Microsoft.App/containerApps");
    const gateway = apps.find((a) => text(a.name).includes("gateway")) as Resource;
    expect(gateway.condition).toBe("[parameters('deployApps')]");
    const props = gateway.properties as Json;
    const config = props["configuration"] as Json;
    expect(config["ingress"]).toMatchObject({ external: true, allowInsecure: false });
    const secrets = config["secrets"] as Json[];
    for (const name of ["database-url", "secrets-master-key"]) {
      const s = secrets.find((x) => x["name"] === name) as Json;
      expect(s["keyVaultUrl"], name).toBeDefined();
      expect(s["value"], name).toBeUndefined();
    }
    const container = ((props["template"] as Json)["containers"] as Json[])[0] as Json;
    expect(text(container["probes"])).toContain("/healthz");
    const env = Object.fromEntries(
      (container["env"] as Json[]).map((e) => [
        e["name"],
        e["value"] ?? `secret:${e["secretRef"]}`,
      ]),
    );
    expect(env).toMatchObject({
      DATABASE_URL: "secret:database-url",
      SECRETS_MASTER_KEY: "secret:secrets-master-key",
      STORAGE_DRIVER: "azure",
      VERIFIER_RPC: "secret:verifier-rpc",
      TRUST_PROXY: "1",
    });
  });

  test("the worker: no ingress, exactly one replica, signing through Key Vault", () => {
    const apps = ofType("Microsoft.App/containerApps");
    const worker = apps.find((a) => text(a.name).includes("worker")) as Resource;
    const config = worker.properties?.["configuration"] as Json;
    expect(config["ingress"]).toBeUndefined();
    const tpl = worker.properties?.["template"] as Json;
    expect(tpl["scale"]).toEqual({ minReplicas: 1, maxReplicas: 1 });
    const env = Object.fromEntries(
      (((tpl["containers"] as Json[])[0] as Json)["env"] as Json[]).map((e) => [
        e["name"],
        e["value"] ?? `secret:${e["secretRef"]}`,
      ]),
    );
    expect(env).toMatchObject({ KEY_SERVICE: "azure", CHAINS: "secret:worker-chains" });
    expect(env["SECRETS_MASTER_KEY"]).toBeUndefined();
  });

  test("the operator job: started by hand, with the worker's image, identity, and settings", () => {
    const job = one("Microsoft.App/jobs");
    const config = job.properties?.["configuration"] as Json;
    expect(config["triggerType"]).toBe("Manual");
    expect(config["scheduleTriggerConfig"]).toBeUndefined();
    expect(config["replicaRetryLimit"]).toBe(0);
    const worker = ofType("Microsoft.App/containerApps").find((a) =>
      text(a.name).includes("worker"),
    ) as Resource;
    const container = (r: Resource) =>
      (((r.properties?.["template"] ?? {}) as Json)["containers"] as Json[])[0] as Json;
    // The same settings as the worker's, so `chain:force --send` signs as the worker would.
    expect(container(job)["env"]).toEqual(container(worker)["env"]);
    expect(container(job)["image"]).toEqual(container(worker)["image"]);
    expect(text(job["identity"])).toBe(text(worker["identity"]));
    expect(config["ingress"]).toBeUndefined();
  });

  test("alerts reach the operator: an email, and rules that read the worker's alert log", () => {
    const group = one("Microsoft.Insights/actionGroups");
    expect(group.condition).toBe("[not(empty(parameters('operatorEmail')))]");
    expect(text(group.properties)).toContain("parameters('operatorEmail')");
    const rules = ofType("Microsoft.Insights/scheduledQueryRules");
    expect(rules).toHaveLength(2);
    // The shared part of the query, on the worker's log lines with "msg":"alert"...
    const shared = text(template["variables"]);
    expect(shared).toContain("ContainerAppConsoleLogs_CL");
    expect(shared).toMatch(/msg.{0,6}:.{0,6}alert/);
    expect(shared).toContain("-worker");
    // ...and each rule's severity: critical within 5 minutes, warnings every 15.
    const bySeverity = Object.fromEntries(
      rules.map((r) => {
        const p = r.properties as Json;
        return [p["severity"], { query: text(p["criteria"]), every: p["evaluationFrequency"] }];
      }),
    );
    expect(bySeverity[1]?.query).toMatch(/severity.{0,6}:.{0,6}critical/);
    expect(bySeverity[1]?.every).toBe("PT5M");
    expect(bySeverity[2]?.query).toMatch(/severity.{0,6}:.{0,6}warning/);
    expect(bySeverity[2]?.every).toBe("PT15M");
    for (const r of rules) expect(text(r.properties)).toContain("actionGroups");
  });
});
