import { BUILT_IN_ROLE_PERMS } from "@luminova/types/role-definition";
import { resolveMemberPerms, type RolePermsDeps } from "./claims-sync/resolve-member-perms.js";
import type { OrdinaryPerms } from "./invite-guards.js";

/** The perms that do NOT make an account privileged to the invite guards.
 *
 *  `Member` is read LIVE, the way claims-sync mints it: every member holds it, the delegate
 *  included, so taking over a plain member gains nothing — and a snapshot would refuse every
 *  redemption once a chapter edits the role.
 *
 *  `Scanner` stays the seed snapshot: only some accounts hold it, so a widened Scanner role
 *  is power a delegate may lack, and such an account is Admin-only. */
export async function readOrdinaryPerms(deps: RolePermsDeps): Promise<OrdinaryPerms> {
  return {
    Member: await resolveMemberPerms(deps, ["Member"], [], { grant: [], revoke: [] }),
    Scanner: BUILT_IN_ROLE_PERMS.Scanner,
  };
}
