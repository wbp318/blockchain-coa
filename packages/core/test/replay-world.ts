// An issuer's history sealed in consecutive seals, with a seal chain that holds them (spec 8.5):
// for the replay tests in core and the CLI.
import {
  type Address,
  type ChainAccess,
  encodeRegistryLog,
  type IssuerRef,
  KIND,
  type Log,
  type PublishedSeal,
  ReplayChain,
  recordHash,
  type SealDocument,
  sealRoot,
} from "../src/index.ts";
import { issuer } from "./fixtures.ts";
import { ADMIN, ISSUED, S1, World } from "./world.ts";

/** The lab's sealer: its own issuer on the seal chain (8.5, "Who seals"). */
export const SEALER = { chainId: 1, registry: `0x${"55".repeat(20)}` as Address, issuerId: 9 };
export const SEALED_AT = ISSUED + 86_400;

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * The World's logs sealed in consecutive ranges, each starting at the block after the last (the
 * first at the issuer's registration), cut before the given log positions.
 */
export function sealsOf(
  logs: readonly Log[],
  cuts: number[],
  sealed: IssuerRef = issuer,
): PublishedSeal[] {
  const out: PublishedSeal[] = [];
  const bounds = [0, ...cuts, logs.length];
  let prev: string | undefined;
  for (let i = 0; i + 1 < bounds.length; i++) {
    const part = logs.slice(bounds[i], bounds[i + 1]);
    const next = logs[bounds[i + 1] as number];
    const seal: SealDocument = {
      type: "seal",
      v: 1,
      issuer: { ...sealed },
      fromBlock:
        i === 0
          ? (part[0] as Log).blockNumber
          : ((out[i - 1] as PublishedSeal).seal as SealDocument).toBlock + 1,
      toBlock: next ? next.blockNumber - 1 : (part.at(-1) as Log).blockNumber,
      count: part.length,
      root: sealRoot(part),
      ...(prev ? { prev } : {}),
    };
    prev = recordHash(seal);
    out.push({ sealHash: prev, seal, logs: clone(part) });
  }
  return out;
}

/** The seal chain, holding these seal hashes recorded with kind Seal under the given sealer. */
export function sealChain(hashes: readonly string[], sealer = SEALER): ChainAccess {
  const at = (n: number) => ({ blockNumber: 10 + n, logIndex: 0, blockTimestamp: SEALED_AT + n });
  const logs: Log[] = [
    encodeRegistryLog(
      {
        name: "IssuerRegistered",
        issuerId: sealer.issuerId,
        admin: ADMIN,
        metadataHash: "0".repeat(64),
        metadataURI: "",
      },
      at(0),
    ),
    encodeRegistryLog(
      {
        name: "SignerSet",
        issuerId: sealer.issuerId,
        signer: S1,
        validFrom: ISSUED - 9 * 86_400,
        validUntil: 0,
      },
      at(1),
    ),
    ...hashes.map((h, i) =>
      encodeRegistryLog(
        {
          name: "Recorded",
          issuerId: sealer.issuerId,
          recordHash: h,
          batchRef: "0".repeat(64),
          kind: KIND.Seal,
          purpose: 0,
          fileHash: "0".repeat(64),
          supersedes: "0".repeat(64),
          signer: S1,
        },
        at(2 + i),
      ),
    ),
  ];
  return new ReplayChain(
    { [`${sealer.chainId}:${sealer.registry}`]: logs },
    { finalizedTimestamp: SEALED_AT + 1000 },
  );
}

/** The World's logs with the COA's in the second seal of three. */
export function sealedLab() {
  const w = new World();
  // A later record, so the third seal holds something after the COA.
  w.record("e".repeat(64), KIND.EvidenceRoot, { at: ISSUED + 1800 });
  const logs = w.logs();
  const coaAt = logs.findIndex((l) => l.topics[2] === w.coaHash);
  const seals = sealsOf(logs, [2, coaAt + 1]);
  return { w, logs, seals, coaAt };
}
