// Roles (spec 9.1) and what the console shows each. The API decides what is allowed; the console
// only leaves out what a role cannot use, from the API's own table.
import { type Perm, ROLE_PERMS, ROLES, type Role } from "@vcoa/api/roles";

export { type Perm, ROLE_PERMS, ROLES, type Role };

export const ROLE_NAMES: Record<Role, string> = {
  receiver: "Sample receiver",
  publisher: "Publisher",
  approver: "Approver",
  admin: "Administrator",
  auditor: "Auditor",
};

export function can(roles: readonly string[], perm: Perm): boolean {
  return roles.some((r) => ROLE_PERMS[r as Role]?.includes(perm) ?? false);
}

export type SectionId = "dashboard" | "intakes" | "coas" | "evidence" | "audit" | "settings";

export interface Section {
  id: SectionId;
  label: string;
  path: string;
  /** The roles whose work is in this section; everyone when absent. */
  roles?: readonly Role[];
}

export const SECTIONS: readonly Section[] = [
  { id: "dashboard", label: "Dashboard", path: "/" },
  {
    id: "intakes",
    label: "Intakes",
    path: "/intakes",
    roles: ["receiver", "publisher", "approver", "auditor"],
  },
  { id: "coas", label: "COAs", path: "/coas", roles: ["publisher", "approver", "auditor"] },
  {
    id: "evidence",
    label: "Evidence",
    path: "/evidence",
    roles: ["publisher", "approver", "auditor"],
  },
  { id: "audit", label: "Audit log", path: "/audit", roles: ["auditor", "admin"] },
  { id: "settings", label: "Settings", path: "/settings", roles: ["admin"] },
];

/** The sections a user with these roles sees, in order. */
export function sectionsFor(roles: readonly string[]): Section[] {
  return SECTIONS.filter((s) => s.roles === undefined || s.roles.some((r) => roles.includes(r)));
}
