// Replay: verifying without the records chain (spec 8.5, 8.7; plan P9.7). Given an issuer's
// published seals and their leaf lists, this checks each list against its seal's root and each
// seal against the seal chain, walks the chain of seals, and replays the accepted logs into the
// issuer's state exactly as the contract would hold it. verify() then runs against that state.
//
// The trust is in the seal chain and in the sealers the caller accepts, never in whoever served
// the seals: a list that does not rebuild its root, or a seal no accepted sealer recorded, is
// refused, and its logs are not replayed. The records chain itself is never read.
import { type ChainAccess, type RegistrySnapshot, ReplayChain } from "./chain-access.ts";
import { ProtocolError } from "./errors.ts";
import { recordHash } from "./hash.ts";
import { EFFECTIVE, EVENT_TOPICS, KIND } from "./registry.ts";
import {
  type IssuerRef,
  type Log,
  LogSchema,
  type SealDocument,
  SealDocumentSchema,
} from "./schemas.ts";
import { verifySealLeafList, walkSealChain } from "./seal.ts";
import { sameIssuer } from "./trust-policy.ts";

/** A seal as the service publishes it (9.2, `GET /public/v1/seals/{sealHash}`), or a mirror. */
export interface PublishedSeal {
  sealHash: string;
  seal: unknown;
  logs: unknown;
}

export interface ReplayedSeal {
  sealHash: string;
  fromBlock: number;
  toBlock: number;
  count: number;
  /** When the seal chain recorded it, under which accepted sealer. */
  sealedAt?: number;
  sealer?: IssuerRef;
  problems: string[];
}

export interface ReplayResult {
  /** Every seal accepted, and the chain of seals whole from the issuer's registration. */
  ok: boolean;
  seals: ReplayedSeal[];
  /** Gaps, overlaps, and links missing in the chain of seals. */
  chainProblems: string[];
  /** Events replayed, from the accepted seals in chain order. */
  events: number;
  firstBlock?: number;
  lastBlock?: number;
  /** The block time of the last sealed event: the replayed state is final up to it. */
  lastEventAt?: number;
  /** The issuer's registry rebuilt from those events. */
  chain: ReplayChain;
}

/**
 * Check the published seals against the seal chain and replay them. Throws if the seal chain
 * cannot be read; anything wrong with a seal is in its `problems`.
 */
export async function replaySeals(
  published: readonly PublishedSeal[],
  opts: { issuer: IssuerRef; sealers: readonly IssuerRef[]; sealChain: ChainAccess },
): Promise<ReplayResult> {
  const { issuer, sealers, sealChain } = opts;
  const snaps = new Map<IssuerRef, RegistrySnapshot>();
  for (const s of sealers) snaps.set(s, await sealChain.snapshot(s.chainId, s.registry));

  const seals: ReplayedSeal[] = [];
  const accepted: { seal: SealDocument; logs: Log[] }[] = [];
  for (const entry of published) {
    const doc = SealDocumentSchema.safeParse(entry.seal);
    if (!doc.success) {
      seals.push({
        sealHash: entry.sealHash,
        fromBlock: 0,
        toBlock: 0,
        count: 0,
        problems: ["not a seal document"],
      });
      continue;
    }
    const seal = doc.data;
    const report: ReplayedSeal = {
      sealHash: entry.sealHash,
      fromBlock: seal.fromBlock,
      toBlock: seal.toBlock,
      count: seal.count,
      problems: [],
    };
    seals.push(report);
    if (recordHash(seal) !== entry.sealHash) {
      report.problems.push("the document does not hash to its seal hash");
    }
    if (!sameIssuer(seal.issuer, issuer)) report.problems.push("the seal is for another issuer");
    const logs = Array.isArray(entry.logs) ? entry.logs.map((l) => LogSchema.safeParse(l)) : [];
    if (!Array.isArray(entry.logs) || logs.some((l) => !l.success)) {
      report.problems.push("the leaf list is not a list of logs");
    }
    const list = logs.flatMap((l) => (l.success ? [l.data] : []));
    const checked = verifySealLeafList(seal, list);
    if (!checked.ok) report.problems.push(`the leaf list: ${checked.reason}`);
    for (const [s, snap] of snaps) {
      const view = await snap.getRecord(s.issuerId, recordHash(seal));
      if (view && view.record.kind === KIND.Seal && view.effective !== EFFECTIVE.Void) {
        report.sealedAt = view.record.recordedAt;
        report.sealer = s;
        break;
      }
    }
    if (report.sealedAt === undefined) {
      report.problems.push("not recorded as a seal on the seal chain by an accepted sealer");
    }
    if (report.problems.length === 0) accepted.push({ seal, logs: list });
  }

  // The chain of seals, from the issuer's registration.
  const registration = accepted
    .flatMap((a) => a.logs)
    .find((l) => l.topics[0] === EVENT_TOPICS.IssuerRegistered);
  const firstBlock = Math.min(...accepted.map((a) => a.seal.fromBlock));
  const walk = walkSealChain(
    accepted.map((a) => a.seal),
    { firstBlock: registration?.blockNumber ?? firstBlock },
  );
  const chainProblems = [
    ...(registration === undefined && accepted.length > 0
      ? ["no accepted seal holds the issuer's registration"]
      : []),
    ...walk.breaks,
    ...walk.conflicts.map(
      ([a, b]) => `seals from blocks ${a.fromBlock} and ${b.fromBlock} overlap (a conflict)`,
    ),
  ];
  if (accepted.length === 0) chainProblems.push("no seal could be accepted");

  // Replay the logs of the seals that link up, in chain order.
  const inOrder = walk.chain.map(
    (s) => accepted.find((a) => a.seal === s) as { seal: SealDocument; logs: Log[] },
  );
  const logs = inOrder.flatMap((a) => a.logs);
  const lastEventAt =
    logs.length === 0 ? undefined : Math.max(...logs.map((l) => l.blockTimestamp));
  // A chain of seals that does not begin at the registration cannot be replayed: the contract's
  // state starts there. Reported, and nothing is replayed.
  let chain: ReplayChain;
  try {
    chain = new ReplayChain(
      { [`${issuer.chainId}:${issuer.registry}`]: logs },
      { finalizedTimestamp: lastEventAt ?? 0 },
    );
  } catch (e) {
    if (!(e instanceof ProtocolError)) throw e;
    chainProblems.push(`the sealed logs cannot be replayed: ${e.message}`);
    chain = new ReplayChain(
      { [`${issuer.chainId}:${issuer.registry}`]: [] },
      { finalizedTimestamp: 0 },
    );
  }
  return {
    ok: seals.every((s) => s.problems.length === 0) && chainProblems.length === 0,
    seals,
    chainProblems,
    events: logs.length,
    ...(logs.length > 0
      ? {
          firstBlock: (logs[0] as Log).blockNumber,
          lastBlock: (logs.at(-1) as Log).blockNumber,
        }
      : {}),
    ...(lastEventAt === undefined ? {} : { lastEventAt }),
    chain,
  };
}

/**
 * Chain access for verify() after a replay: the issuer's registry from the replayed state, the
 * seal chain as given, and nothing else from the records chain, which a replay never reads.
 */
export function replayedChainAccess(
  replayed: ReplayResult,
  issuer: IssuerRef,
  sealChain: ChainAccess,
): ChainAccess {
  return replayedRegistriesAccess([{ replayed, issuer }], sealChain);
}

/**
 * The same for a lab with linked registries (6.5, 8.7): each registry replayed from its own seals
 * and read from its rebuilt state. Any other registry on a chain a replay covers is refused; other
 * chains, such as the seal chain, are read through `sealChain`.
 */
export function replayedRegistriesAccess(
  parts: readonly { replayed: ReplayResult; issuer: IssuerRef }[],
  sealChain: ChainAccess,
): ChainAccess {
  return {
    snapshot: async (chainId, registry) => {
      const part = parts.find(
        (p) =>
          p.issuer.chainId === chainId &&
          p.issuer.registry.toLowerCase() === registry.toLowerCase(),
      );
      if (part !== undefined) return part.replayed.chain.snapshot(chainId, part.issuer.registry);
      if (parts.some((p) => p.issuer.chainId === chainId)) {
        throw new ProtocolError(
          "chain.unknown",
          `a replay does not read the records chain: no registry ${registry} on chain ${chainId}`,
        );
      }
      return sealChain.snapshot(chainId, registry);
    },
  };
}
