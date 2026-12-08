import { cargoProtection, overridesGrantAdmin } from "@luminova/auth/invite-rule";
import type { Member, Position } from "@luminova/types";

/**
 * Client mirror of the CEL / Admin guard `issueInvite` applies to a non-Admin caller: a
 * delegate may invite everyone else. The refusals are tagged with the `ProvisionBlockReason`
 * union in `@luminova/types`.
 *
 * NOT a security boundary: beacon is, and it re-derives this server-side. This exists so the
 * entry points that offer "invitar / enviar acceso" do not offer it for a member the callable
 * refuses on every click. One function, not a predicate re-typed per entry point.
 *
 * Fails CLOSED like beacon: an unresolvable cargo id might be CEL.
 */
type GateCargo = Pick<Position, "grants" | "category">;

/** `seatedCargos`: every cargo across EVERY term, past included. `undefined` = did not
 *  resolve. */
function provisionBlockedForNonAdmin(seatedCargos: readonly (GateCargo | undefined)[]): boolean {
  return cargoProtection(seatedCargos.map((cargo) => cargo ?? null)) !== null;
}

/** Resolves a cargo id against the catalog. A callback rather than a `Position[]` or a Map so
 *  each caller passes whatever it already holds. */
export type CargoLookup = (id: string) => GateCargo | undefined;

/** `provisionBlockedForNonAdmin` for a stored member doc.
 *
 *  `callerIsAdmin` is a PARAMETER rather than a `!isAdmin &&` at each call site, for the same
 *  reason `positionsLockedForEditor` takes its flag: three call sites typing the same conjunct
 *  is how the cargo predicates drifted, and this function is even NAMED for the conjunct. An
 *  Admin is subject to none of these refusals — beacon's guards are all `!callerHoldsAdminRole`. */
export function memberProvisionBlocked(
  member: Member,
  cargo: CargoLookup,
  callerIsAdmin: boolean,
): boolean {
  // BEFORE the Admin early-return: this is not a delegation refusal. beacon refuses
  // `member-not-active` for EVERY caller, so an Admin is as unable to invite an expelled
  // member as a delegate is.
  //
  // Both fields, because they have two writers: `setStatus` writes only `status`, `softDelete`
  // only `active`. An expelled member keeps `active: true` and stays in the roster — the
  // `getAll` query filters on `active`, not `status` — so without the second half the row menu
  // offered "Invitar acceso" for someone the board had removed.
  //
  // Hidden rather than left to refuse, unlike the beacon-only refusals below: those
  // depend on state no client can read, whereas `status` is right here on the member doc. A
  // control that can NEVER succeed is the render-then-die shape this module exists to prevent,
  // not the "sometimes refuses with a clear reason" case its comment defends.
  if (member.active !== true || member.status === "Desafiliado") return true;
  if (callerIsAdmin) return false;
  // `?? []` on absent/null only — an EMPTY-STRING cargoId must NOT be skipped. beacon's
  // readCargoIds pushes "" deliberately ("a malformed shape must never read as 'no cargo' —
  // that is the guard's own bypass"), and "" then fails isSafeDocId at the port and refuses.
  // A truthiness test here would skip it, promise an invite, and 403 with a message about a
  // cargo that does not exist. It falls through to the `cargo === undefined` clause instead.
  const cargoIds = Object.values(member.positions ?? {}).flatMap((term) =>
    term.cargoId === undefined || term.cargoId === null ? [] : [term.cargoId],
  );
  // NO `hasLogin` CONJUNCT: an existing login is the RECOVERY branch, not a refusal.
  // The adoption and self-heal branches, an Admin custom role and the account's claims stay
  // beacon-only: they surface through the tagged refusal rather than by hiding the control.
  return (
    overridesGrantAdmin(member.permissionOverrides) ||
    provisionBlockedForNonAdmin(cargoIds.map(cargo))
  );
}

/** `provisionBlockedForNonAdmin` for a member about to be CREATED: a non-Admin cannot write
 *  `uid`, `roleIds` or `permissionOverrides` on create, so only the cargo can matter. */
export function draftProvisionBlocked(
  cargoId: string | null | undefined,
  cargo: CargoLookup,
  callerIsAdmin: boolean,
): boolean {
  if (callerIsAdmin) return false;
  // Explicitly null/undefined, NOT truthiness: "" is a malformed id, not "no cargo".
  return provisionBlockedForNonAdmin(
    cargoId === null || cargoId === undefined ? [] : [cargo(cargoId)],
  );
}
