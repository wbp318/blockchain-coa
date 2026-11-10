// The organization a request runs in: its issuer binding (spec 6.2) and jurisdiction profile.
import { getProfile, type IssuerRef, type JurisdictionProfile } from "@vcoa/core";
import { organizations, type Tx } from "@vcoa/db";
import { eq } from "drizzle-orm";

export interface OrgContext {
  issuer: IssuerRef;
  profile: JurisdictionProfile;
  domain: string;
  verifyBaseUrl: string;
  settings: Record<string, unknown>;
}

export async function orgContext(tx: Tx, orgId: string): Promise<OrgContext> {
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
  if (org === undefined) throw new Error(`organization ${orgId} is not visible`);
  return {
    issuer: { chainId: org.chainId, registry: org.registry, issuerId: org.issuerId },
    profile: getProfile(org.profile),
    domain: org.domain,
    verifyBaseUrl: org.verifyBaseUrl,
    settings: org.settings,
  };
}
