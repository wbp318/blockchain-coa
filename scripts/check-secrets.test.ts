// Secret scanning (plan P10.3): the pinned gitleaks with .gitleaks.toml finds secrets planted in a
// scratch repository, in its history, staged, and unstaged, without printing them; the public
// values the config allows are not findings; and this repository has none. The planted secrets
// are made at run time from random bytes, so no file here holds one. Needs the network once, for
// the binary.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CONFIG, gitleaks, scan } from "./check-secrets.ts";

let bin = "";
const dirs: string[] = [];
before(async () => {
  bin = await gitleaks();
});
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function scratchRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "vcoa-secrets-"));
  dirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "test@example.invalid");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "commit.gpgsign", "false");
  return dir;
}

const pick = (alphabet: string, n: number) =>
  Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join("");
const hex32 = () => randomBytes(32).toString("hex");

test("this repository: nothing in its history, nor in its staged or unstaged changes", () => {
  const found = scan(bin, join(CONFIG, ".."));
  assert.deepEqual(
    found.map((f) => `${f.RuleID} ${f.File}:${f.StartLine}`),
    [],
  );
});

test("planted secrets are found in history, staged, and unstaged, and never printed", () => {
  const dir = scratchRepo();
  const key = `0x${hex32()}`;
  const ghToken = `ghp_${pick("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 36)}`;
  const signer = hex32();
  writeFileSync(join(dir, "deploy.ts"), `export const DEPLOYER_PRIVATE_KEY = "${key}";\n`);
  writeFileSync(join(dir, "notes.md"), "Nothing here.\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "a commit with a key in it");
  writeFileSync(join(dir, "ci.env"), `SIGNER_KEY=${signer}\n`);
  git(dir, "add", "ci.env");
  writeFileSync(join(dir, "notes.md"), `Nothing here.\nGITHUB_TOKEN=${ghToken}\n`);
  const wallet = hex32();
  writeFileSync(join(dir, "stray.env"), `WALLET_KEY=${wallet}\n`); // new, never added

  const found = scan(bin, dir);
  const rules = new Set(found.map((f) => f.RuleID));
  assert.ok(rules.has("hex-private-key"), [...rules].join(", "));
  assert.ok(rules.has("github-pat"), [...rules].join(", "));
  const seen = found.map((f) => `${f.Scan} ${f.RuleID} ${f.File}`).join("; ");
  const byFile = Object.fromEntries(found.map((f) => [f.File.replaceAll("\\", "/"), f]));
  assert.ok(byFile["deploy.ts"]?.Commit, `the committed key is found in its commit: ${seen}`);
  assert.ok(byFile["ci.env"] !== undefined, `the staged token is found: ${seen}`);
  assert.ok(byFile["notes.md"] !== undefined, `the unstaged change is found: ${seen}`);
  assert.ok(byFile["stray.env"] !== undefined, `the untracked file is found: ${seen}`);
  const printed = JSON.stringify(found);
  for (const secret of [key.slice(2), ghToken, signer, wallet])
    assert.ok(!printed.includes(secret));
});

test("the allowed public values are not findings, but a real key beside them is", () => {
  const dir = scratchRepo();
  const lines = [
    "var roles = {",
    "  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'",
    "  keyVaultCryptoUser: '12338af0-0e69-4776-bea7-57ae8d297424'",
    "}",
    `{ "secretKeyHex": "263dbd792f5b1be47ed85f8938c0f29586af0d3ac7b977f21c278fe1462040e3" }`,
  ];
  writeFileSync(join(dir, "public.txt"), `${lines.join("\n")}\n`);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "public values only");
  assert.deepEqual(scan(bin, dir), []);
  writeFileSync(join(dir, "public.txt"), `${lines.join("\n")}\n{ "secretKeyHex": "${hex32()}" }\n`);
  git(dir, "commit", "-q", "-am", "and a real one");
  assert.deepEqual(
    scan(bin, dir).map((f) => f.RuleID),
    ["hex-private-key"],
  );
});
