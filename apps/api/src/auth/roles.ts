// Roles and permissions (spec 9.1), with no dependencies, so the lab console uses this same table
// (exported as @vcoa/api/roles) to decide what to show each user. The API alone enforces it.

export type Role = "receiver" | "publisher" | "approver" | "admin" | "auditor";
export type Perm = "intake:write" | "coa:write" | "coa:publish" | "admin" | "audit" | "read";

export const ROLES: readonly Role[] = ["receiver", "publisher", "approver", "admin", "auditor"];

/**
 * What each role may do (spec 9.1). Every role may read records; the audit log and its export
 * are for auditors and administrators.
 */
export const ROLE_PERMS: Record<Role, Perm[]> = {
  receiver: ["intake:write", "read"],
  publisher: ["coa:write", "read"],
  approver: ["coa:publish", "read"],
  admin: ["admin", "audit", "read"],
  auditor: ["audit", "read"],
};
