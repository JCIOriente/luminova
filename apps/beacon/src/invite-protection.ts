import type { Role } from "@luminova/auth/roles";
import { cargoProtection, type Cargo, type Protection } from "@luminova/auth/invite-rule";
import type { PermissionCode } from "@luminova/types";
import { parseMember } from "./claims-sync/parse-member.js";
import { logError } from "./firestore-util.js";
import { claimsAreAdmin, readCargoIds } from "./invite-guards.js";

export interface ProtectionDeps {
  /** Null when the id is unusable or the cargo cannot be read. */
  getCargo(cargoId: string): Promise<Cargo | null>;
  /** `resolveMemberPerms`, the resolution claims-sync mints from. */
  getEffectivePerms(
    roles: Role[],
    roleIds: string[],
    overrides: { grant: PermissionCode[]; revoke: PermissionCode[] },
  ): Promise<PermissionCode[]>;
}

/** Why only an Admin may invite this member, or null when a delegate may. The ONE decision
 *  both `issueInvite` and `redeemInvite` ask, so a link that can be issued can be redeemed. */
export async function inviteProtection(
  deps: ProtectionDeps,
  memberId: string,
  member: Record<string, unknown>,
  claims: Record<string, unknown> | undefined,
): Promise<Protection | null> {
  const cargos: (Cargo | null)[] = await Promise.all(
    readCargoIds(member).map((id) => deps.getCargo(id)),
  );
  const fromCargos = cargoProtection(cargos);
  if (fromCargos !== null) return fromCargos;
  if (claimsAreAdmin(claims)) return "admin";

  // An Admin by custom role or override who has no claims yet.
  const { roleIds, permissionOverrides } = parseMember(member, { memberId, logError });
  // Deduplicated: these become a Firestore `in` filter, which rejects more than 30 values.
  const roles = new Set<Role>(["Member", ...cargos.flatMap((c) => c?.grants ?? [])]);
  const perms = await deps.getEffectivePerms([...roles], roleIds, permissionOverrides);
  return perms.includes("manage:all") ? "admin" : null;
}
