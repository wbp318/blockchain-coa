// Generates docs/protocol.md, the publishable form of the protocol (plan P3.4): spec sections 6,
// 7, and 8.5 taken verbatim from SPEC.md, the public-endpoint rule from 9.2, and appendices an
// independent implementer needs (ABI constants and return layouts, vectors, schemas).
//   node --conditions=source scripts/gen-protocol-doc.ts           write it
//   node --conditions=source scripts/gen-protocol-doc.ts --check   fail if it is out of date
// Edit SPEC.md, never docs/protocol.md.
import { readFileSync, writeFileSync } from "node:fs";
import { coaRegistryAbi } from "@vcoa/chain";
import { EVENT_SIGNATURES, EVENT_TOPICS, PROTOCOL_VERSION } from "@vcoa/core";
import { type AbiFunction, type AbiParameter, toFunctionSelector, toFunctionSignature } from "viem";

const root = new URL("..", import.meta.url);
const spec = readFileSync(new URL("SPEC.md", root), "utf8").replace(/\r\n/g, "\n");

function between(start: string, end: string): string {
  const i = spec.indexOf(start);
  const j = spec.indexOf(end, i + start.length);
  if (i < 0 || j < 0) throw new Error(`SPEC.md has no section between "${start}" and "${end}"`);
  return spec.slice(i, j).trimEnd();
}

/** The spec's relative links point from the repository root; this document is one folder down. */
const relink = (md: string) =>
  md.replace(/\]\((?!https?:|#|mailto:|\/)([^)\s]+)\)/g, (_m, path: string) => `](../${path})`);

const section6and7 = relink(between("## 6. Protocol (normative)", "## 8. Blockchain selection"));
const section85 = relink(
  between("### 8.5 The Ethereum seal (normative)", "### 8.6 Operating details"),
);
const publicEndpoints = relink(between("**Public endpoints**", "**COA states.**"));

// ---------------------------------------------------------------- ABI appendix

type Fn = AbiFunction & { stateMutability: string };
const functions = (coaRegistryAbi as readonly { type: string }[]).filter(
  (x): x is Fn => x.type === "function",
);
const reads = functions.filter((f) => f.stateMutability === "view" || f.stateMutability === "pure");
const writes = functions.filter(
  (f) => f.stateMutability !== "view" && f.stateMutability !== "pure",
);
const errors = (coaRegistryAbi as readonly { type: string; name?: string }[]).filter(
  (x) => x.type === "error",
);

/** Each output's 32-byte words, flattened in order: every return value here is static. */
function words(params: readonly AbiParameter[], prefix = ""): string[] {
  const out: string[] = [];
  for (const p of params) {
    const name = `${prefix}${p.name || (prefix === "" ? "value" : "")}`;
    if (p.type === "tuple" && "components" in p) {
      out.push(...words(p.components, p.name ? `${prefix}${p.name}.` : prefix));
      continue;
    }
    out.push(
      `${name} (${p.type}${"internalType" in p && p.internalType?.startsWith("enum") ? `, ${p.internalType}` : ""})`,
    );
  }
  return out;
}

const fnRow = (f: Fn) => `| \`${toFunctionSignature(f)}\` | \`${toFunctionSelector(f)}\` |`;

const layoutSection = reads
  .filter((f) =>
    f.outputs.every(
      (o) =>
        !o.type.endsWith("[]") &&
        o.type !== "string" &&
        !(o.type === "tuple" && JSON.stringify(o).includes('"string"')),
    ),
  )
  .map((f) => {
    const w = words(f.outputs);
    return `**${f.name}** returns ${w.length} word${w.length === 1 ? "" : "s"}:\n\n${w.map((x, i) => `${i}. ${x}`).join("\n")}`;
  })
  .join("\n\n");

const appendix = `## Appendix A. Contract constants (normative)

Computed from the compiled registry ([packages/contracts](../packages/contracts), solc 0.8.38, EVM version osaka). A
verifier needs no Keccak-256 implementation: it uses these constants (6.1).

### A.1 Event topics

The first topic of every log, \`keccak256\` of the event signature. Enums are \`uint8\` in signatures.

| Event | Signature | Topic |
|---|---|---|
${Object.entries(EVENT_SIGNATURES)
  .map(
    ([name, sig]) =>
      `| ${name} | \`${sig}\` | \`${EVENT_TOPICS[name as keyof typeof EVENT_TOPICS]}\` |`,
  )
  .join("\n")}

Indexed parameters follow as topics, in order; the others are ABI-encoded in \`data\`. The
parameters of each event are listed in 7.4.

### A.2 Read functions

| Function | Selector |
|---|---|
${reads.map(fnRow).join("\n")}

Calls are \`eth_call\` with the selector followed by the ABI-encoded arguments, each argument
one 32-byte word (\`uint64\` and \`uint256\` big-endian, \`bytes32\` as is, \`address\` left-padded).

### A.3 Return layouts

Every value below is static, so the return data is exactly this many 32-byte words, in this
order. Integers and enums are big-endian in the low bytes of their word; an address is the low
20 bytes. \`batchRecords\` and \`batchIssuers\` return a dynamic array (offset word, length word,
then one word per element); \`getIssuer\` returns a tuple containing a string, ABI-encoded as
usual.

${layoutSection}

### A.4 Write functions

| Function | Selector |
|---|---|
${writes.map(fnRow).join("\n")}

### A.5 Errors

| Error | Selector |
|---|---|
${errors.map((e) => `| ${e.name} | \`${toFunctionSelector(`${e.name}()`)}\` |`).join("\n")}

## Appendix B. Where verifiers find bundles

From the system specification, section 9.2.

${publicEndpoints}

## Appendix C. Test vectors and schemas

- **Test vectors**: [packages/core/test-vectors/](../packages/core/test-vectors/). Every conforming implementation reproduces
  every vector; its [README.md](../packages/core/test-vectors/README.md) says what each proves. The verdict scenarios include the
  registry's event logs, so a verifier can be tested without a chain by replaying them (8.5).
- **JSON Schema** for every document: [packages/core/json-schema/](../packages/core/json-schema/). JSON Schema cannot express
  the cross-member rules or the canonical JSON profile; the text above is normative.
`;

const doc = `# Verified COA protocol, version ${PROTOCOL_VERSION}

| | |
|---|---|
| Status | Stable; frozen at the first production deployment |
| Source | Generated from [SPEC.md](../SPEC.md) sections 6, 7, and 8.5 by [scripts/gen-protocol-doc.ts](../scripts/gen-protocol-doc.ts). Edit the specification, not this file. |
| Licence | All rights reserved (the repository's LICENSE); the owner may publish it under an open licence (system specification, O2) |

This document is everything needed to implement a verifier for Verified COA records
independently: the data formats, the hashes, the batch reference, the registry contract and its
events, the verification algorithm, and the Ethereum seal. An implementation that follows it
and reproduces the test vectors (Appendix C) is conforming.

References to sections outside 6, 7, and 8.5, such as 3.3, 9.2, or 14.1, are to the full system
specification and are informative only, except Appendix B, which reproduces the one rule from
9.2 that a verifier needs.

${section6and7}

## 8. The Ethereum seal

${section85}

${appendix}`;

const out = new URL("docs/protocol.md", root);
if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(out, "utf8");
  } catch {}
  if (current !== doc) {
    console.error(
      "docs/protocol.md is out of date. Run: node --conditions=source scripts/gen-protocol-doc.ts",
    );
    process.exit(1);
  }
  console.log("docs/protocol.md is up to date.");
} else {
  writeFileSync(out, doc);
  console.log("wrote docs/protocol.md");
}
