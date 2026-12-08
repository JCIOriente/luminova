import type { PositionCategory } from "@luminova/types";
import type { Role } from "./roles.js";

/** WHO ONLY AN ADMIN MAY INVITE: the CEL and Admins. Everyone else is open to a
 *  `create:MemberLogin` delegate, whatever they hold. Beacon enforces it and backstage mirrors
 *  it, both through these functions. */

export interface Cargo {
  category: string;
  grants: readonly Role[];
}

export type Protection = "executive-committee" | "admin" | "cargo-unreadable";

const KNOWN_CATEGORIES: ReadonlySet<string> = new Set<PositionCategory>(["CEL", "JDL", "Comision"]);

/** What the member's cargos (every term, past included) say about them. A cargo that could not
 *  be read, or whose category is not one we know, might be CEL, so it fails closed. */
export function cargoProtection(cargos: readonly (Cargo | null)[]): Protection | null {
  if (cargos.some((c) => c?.category === "CEL")) return "executive-committee";
  if (cargos.some((c) => c?.grants.includes("Admin"))) return "admin";
  if (cargos.some((c) => c === null || !KNOWN_CATEGORIES.has(c.category)))
    return "cargo-unreadable";
  return null;
}

/** Whether per-member overrides leave the member holding `manage:all`. */
export function overridesGrantAdmin(
  overrides: { grant?: readonly string[]; revoke?: readonly string[] } | null | undefined,
): boolean {
  return (
    (overrides?.grant?.includes("manage:all") ?? false) &&
    !(overrides?.revoke?.includes("manage:all") ?? false)
  );
}
