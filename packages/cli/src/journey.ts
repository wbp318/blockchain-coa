// Assemble a bale's journey file (spec 6.4, 11): one step per party that handled the bale, each the
// party's verification link (what the QR on its certificate leads to) and the bale's tag or leaf.
// A mill that collects the links collects the file; the verifier's /journey page checks it, on each
// party's own host. The file only names the parties: nothing here reads a host or the chain.
import { parseLink } from "@vcoa/core";

/** The most steps the verifier's page reads. */
export const MAX_JOURNEY_STEPS = 20;

export interface JourneyOptions {
  /** The label the parties' certificates give the bale. */
  tag?: string | undefined;
  /** The fingerprint of the bale's leaf, 64 lowercase hexadecimal digits. */
  leaf?: string | undefined;
}

export class JourneyError extends Error {}

/** The journey file for these verification links, in order, or a JourneyError saying why not. */
export function assembleJourney(links: string[], opts: JourneyOptions) {
  if (links.length === 0) throw new JourneyError("at least one verification link");
  if (links.length > MAX_JOURNEY_STEPS)
    throw new JourneyError(`at most ${MAX_JOURNEY_STEPS} parties: the verifier reads no more`);
  const tag = opts.tag;
  const leaf = opts.leaf?.toLowerCase();
  if (tag === undefined && leaf === undefined) throw new JourneyError("--tag or --leaf: the bale");
  if (tag !== undefined && (tag.length === 0 || tag.length > 200))
    throw new JourneyError("--tag: 1 to 200 characters");
  if (leaf !== undefined && !/^[0-9a-f]{64}$/.test(leaf))
    throw new JourneyError("--leaf: 64 hexadecimal digits");
  const steps = links.map((link) => {
    let parsed: ReturnType<typeof parseLink>;
    try {
      parsed = parseLink(link.trim());
    } catch {
      throw new JourneyError(`not a verification link (https://host/v/<id>): ${link}`);
    }
    // What the verifier's page accepts: https, or http on this computer for development.
    if (
      !/^https:\/\//.test(parsed.baseUrl) &&
      !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(parsed.baseUrl)
    )
      throw new JourneyError(`a journey names https hosts: ${link}`);
    return {
      base: parsed.baseUrl,
      coaId: parsed.id,
      ...(tag === undefined ? {} : { tag }),
      ...(leaf === undefined ? {} : { leaf }),
    };
  });
  return { type: "bale-journey" as const, v: 1 as const, steps };
}
