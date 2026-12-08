import type { Role } from "@luminova/auth/roles";
import { isSafeDocId } from "./firestore-util.js";

/** The pure half of the invite guard, in a module the RULES-TEST package can import.
 *
 *  Same split, and the same reason, as `assignable-cargo-core.ts`: `tests/firestore-rules/`
 *  cannot resolve `@luminova/types` for value, so a parity test can only import a module whose
 *  runtime imports it can follow. TYPE-ONLY across that boundary.
 *
 *  THE RULE: a `create:MemberLogin` delegate may mint a link for anyone except the CEL and
 *  Admins. It names who is protected, never what an invitee may hold, so a new role, cargo
 *  grant or permission cannot start refusing links. Evaluated at issue and again at
 *  redemption, because the token outlives the decision by up to 48 hours. */

/** Claims carried over when ADOPTING an Auth account not currently linked to the member. An
 *  orphaned account may still hold org roles (even Admin); only these survive, everything else
 *  must be re-earned through claims-sync. */
export const ADOPTABLE_ROLES = ["Member", "Scanner"] as const;

/** Every cargo id in the member's positions map, for the invite guard.
 *
 *  EVERY term, not just the current one — and that is the point. `syncMemberClaims` reads
 *  `positions[currentTermKey()]` at TRIGGER time, so a future-term entry is invisible today
 *  and mints on the UTC-year rollover. All client write lanes are term-pinned, so such a map
 *  takes a console edit, an admin-SDK write or a legacy migration.
 *
 *  Yields:
 *    a usable id   — read its grants.
 *    ""            — present but unreadable (a non-object entry, a non-string or empty
 *                    cargoId, or an id `isSafeDocId` rejects). Deliberately NOT skipped: ""
 *                    fails `isSafeDocId` at the port too, so the guard refuses. A malformed
 *                    shape must never read as "no cargo" — that is the guard's own bypass.
 *  A genuinely absent cargo yields nothing, so an unseated member produces an empty list. */
export function readCargoIds(member: Record<string, unknown>): string[] {
  const positions = member.positions;
  if (positions === undefined || positions === null) return [];
  if (typeof positions !== "object") return [""];
  const ids: string[] = [];
  for (const term of Object.values(positions as Record<string, unknown>)) {
    if (term === undefined || term === null) continue;
    if (typeof term !== "object") {
      ids.push("");
      continue;
    }
    const cargoId = (term as { cargoId?: unknown }).cargoId;
    if (cargoId === undefined || cargoId === null) continue;
    if (typeof cargoId !== "string" || cargoId.length === 0) {
      ids.push("");
      continue;
    }
    ids.push(isSafeDocId(cargoId) ? cargoId : "");
  }
  return [...new Set(ids)];
}

export interface Cargo {
  category: string;
  grants: Role[];
}

export type Protection = "executive-committee" | "admin" | "cargo-unreadable";

/** What the member's cargos (every term, past included) say about them. `null` entries are
 *  cargos that could not be read: they might be CEL, so they fail closed. */
export function cargoProtection(cargos: readonly (Cargo | null)[]): Protection | null {
  if (cargos.some((c) => c?.category === "CEL")) return "executive-committee";
  if (cargos.some((c) => c?.grants.includes("Admin"))) return "admin";
  if (cargos.includes(null)) return "cargo-unreadable";
  return null;
}

/** Whether a LIVE AUTH ACCOUNT is an Admin's. The member doc cannot answer this alone: claims
 *  outlive the doc state that minted them. ABSENT claims are a genuine empty; a shape this
 *  cannot read fails closed. */
export function claimsAreAdmin(claims: Record<string, unknown> | undefined): boolean {
  if (claims === undefined || claims === null) return false;
  if (typeof claims !== "object" || Array.isArray(claims)) return true;
  const holds = (value: unknown, power: string): boolean => {
    if (value === undefined || value === null) return false;
    return !Array.isArray(value) || value.includes(power);
  };
  return holds(claims.roles, "Admin") || holds(claims.perms, "manage:all");
}
