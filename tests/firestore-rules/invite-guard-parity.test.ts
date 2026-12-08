import { describe, expect, it } from "vitest";
import type { Member, Position } from "@luminova/types";
// The SAME modules both sides actually run. `invite-guards.ts` is the beacon half, split out
// of issue-member-invite.ts for exactly this reason — it imports only ./firestore-util.js and
// nothing from @luminova/types for value, which is what lets this package load it (same
// constraint, and the same fix, as assignable-cargo-core.ts).
import { cargoProtection, overridesGrantAdmin, type Cargo } from "@luminova/auth/invite-rule";
import { readCargoIds } from "../../apps/beacon/src/invite-guards";
import { memberProvisionBlocked } from "../../apps/backstage/src/features/members/lib/provision-gate";

// THE CONTRACT: for every (principal × member shape × cargo) triple, IF backstage offers the
// "invitar / recuperar acceso" control, THEN beacon's guards must allow the call.
//
// An IMPLICATION, not equality — the same discipline cargo-assignment-parity.test.ts
// documents. The client is deliberately stricter nowhere here, but it is deliberately
// BLINDER in three places, and those are the conjuncts this test does NOT cover:
//
//   - the ADOPTION branch: the client cannot see whether an Auth account already exists for
//     an unlinked member's address.
//   - the SELF-HEAL branch: nor whether a linked account was deleted out of band.
//   - claims and custom roles: nor another user's claims, nor whether a role makes them Admin.
//
// All three depend on Auth-directory state no client can read, so they are handled by
// beacon's tagged refusal plus `refusalMessage` rather than by hiding the control. Showing a
// control that sometimes refuses with a clear reason is correct here; hiding it on a guess is
// what produced the #224 regression.
//
// No emulator is needed: both halves are pure predicates over a member document.

/** Beacon's non-Admin guard, as the callable runs it over the member doc. A cargo missing
 *  from CARGOS stands in for deps.getCargo returning null. */
function beaconGuardsAllow(member: Record<string, unknown>, callerIsAdmin: boolean): boolean {
  // Mirrors issueInvite's ORDER: membership standing is checked before the Admin branch,
  // because `member-not-active` is not a delegation refusal — it refuses every caller.
  if (member.active !== true || member.status === "Desafiliado") return false;
  if (callerIsAdmin) return true;
  const overrides = member.permissionOverrides as
    { grant?: string[]; revoke?: string[] } | undefined;
  if (overridesGrantAdmin(overrides)) return false;
  return cargoProtection(readCargoIds(member).map((id) => CARGOS[id] ?? null)) === null;
}

const CARGOS: Record<string, Cargo> = {
  "grant-free": { category: "JDL", grants: [] },
  "granting-director": { category: "JDL", grants: ["Membership"] },
  "admin-director": { category: "JDL", grants: ["Admin"] },
  "grant-free-cel": { category: "CEL", grants: [] },
  presidente: { category: "CEL", grants: ["Admin"] },
  tesorero: { category: "CEL", grants: ["Treasury"] },
};
const lookupCargo = (id: string) => CARGOS[id] as Pick<Position, "grants" | "category"> | undefined;

interface Fixture {
  name: string;
  member: Record<string, unknown>;
}

const base = { id: "m1", name: "Ana", email: "ana@jci.bo", active: true, deletedAt: null };

const FIXTURES: Fixture[] = [
  { name: "brand new, unprovisioned, grant-free, unseated", member: { ...base } },
  // THE D3 SHAPE: provisioned, grant-free, unseated. Before this change the client's hasLogin
  // conjunct hid the control for this member while beacon allowed the call.
  { name: "provisioned, grant-free, unseated", member: { ...base, uid: "u1" } },
  {
    name: "provisioned + grant-free cargo",
    member: {
      ...base,
      uid: "u1",
      positions: { "2026": { cargoId: "grant-free", comisionIds: [] } },
    },
  },
  {
    name: "unprovisioned + power cargo",
    member: { ...base, positions: { "2026": { cargoId: "presidente", comisionIds: [] } } },
  },
  {
    name: "provisioned + power cargo",
    member: { ...base, uid: "u1", positions: { "2026": { cargoId: "tesorero", comisionIds: [] } } },
  },
  {
    name: "FUTURE-term power cargo only",
    member: {
      ...base,
      uid: "u1",
      positions: { "2027": { cargoId: "presidente", comisionIds: [] } },
    },
  },
  // Membership STANDING, not a delegation refusal — beacon refuses `member-not-active` for
  // every caller. Both shapes, because the two fields have two writers: an expelled member
  // keeps active:true and stays in the roster.
  { name: "expelled (Desafiliado), still active:true", member: { ...base, status: "Desafiliado" } },
  { name: "soft-deleted (active:false)", member: { ...base, active: false } },
  { name: "direct roleIds", member: { ...base, uid: "u1", roleIds: ["r1"] } },
  {
    name: "granting director",
    member: {
      ...base,
      uid: "u1",
      positions: { "2026": { cargoId: "granting-director", comisionIds: [] } },
    },
  },
  {
    name: "Admin cargo outside the CEL",
    member: { ...base, positions: { "2026": { cargoId: "admin-director", comisionIds: [] } } },
  },
  {
    name: "grant-free CEL cargo",
    member: { ...base, positions: { "2026": { cargoId: "grant-free-cel", comisionIds: [] } } },
  },
  {
    name: "PAST-term CEL cargo",
    member: { ...base, positions: { "2019": { cargoId: "tesorero", comisionIds: [] } } },
  },
  {
    name: "manage:all override",
    member: { ...base, permissionOverrides: { grant: ["manage:all"], revoke: [] } },
  },
  {
    name: "permissionOverrides.grant",
    member: { ...base, uid: "u1", permissionOverrides: { grant: ["update:Showcase"], revoke: [] } },
  },
  {
    name: "revoke-only override (mints nothing)",
    member: { ...base, uid: "u1", permissionOverrides: { grant: [], revoke: ["update:Showcase"] } },
  },
  {
    name: "unreadable cargo id",
    member: { ...base, uid: "u1", positions: { "2026": { cargoId: "ghost", comisionIds: [] } } },
  },
  {
    name: "empty-string cargo id",
    member: { ...base, uid: "u1", positions: { "2026": { cargoId: "", comisionIds: [] } } },
  },
  {
    name: "explicitly-null cargo id",
    member: { ...base, uid: "u1", positions: { "2026": { cargoId: null, comisionIds: [] } } },
  },
];

const PRINCIPALS: { name: string; isAdmin: boolean }[] = [
  { name: "a create:MemberLogin delegate", isAdmin: false },
  { name: "an Admin", isAdmin: true },
];

describe("invite guard parity — the client never offers what beacon refuses", () => {
  for (const principal of PRINCIPALS) {
    for (const fixture of FIXTURES) {
      it(`${principal.name} · ${fixture.name}`, () => {
        const offered = !memberProvisionBlocked(
          fixture.member as unknown as Member,
          lookupCargo,
          principal.isAdmin,
        );
        if (!offered) return; // the implication is satisfied; nothing to check
        expect(beaconGuardsAllow(fixture.member, principal.isAdmin)).toBe(true);
      });
    }
  }

  // The converse, over the same fixtures: what the member doc shows beacon allows, the client
  // offers. Without it a delegate silently loses the button for people they may invite.
  it("offers a delegate exactly what beacon allows", () => {
    for (const f of FIXTURES) {
      const offered = !memberProvisionBlocked(f.member as unknown as Member, lookupCargo, false);
      expect([f.name, offered]).toEqual([f.name, beaconGuardsAllow(f.member, false)]);
    }
  });

  // WITHOUT THIS THE SUITE ABOVE PROVES NOTHING. `clientOffersInvite => beaconGuardsAllow` is
  // VACUOUSLY TRUE whenever the client offers nothing — which is precisely the defect this
  // file exists to catch. The client's `hasLogin` conjunct was a MOUNT gate in
  // member-row-menu.tsx, so before the D3 fix the delegate was offered the control for zero
  // provisioned members and every row above passed while delegated recovery shipped as dead
  // code. So: assert the offered set is non-empty for the D3 principal on the D3 member.
  it("NON-VACUITY: a delegate IS offered the control for a provisioned, grant-free member", () => {
    const d3Member = { ...base, uid: "u1" } as unknown as Member;
    expect(memberProvisionBlocked(d3Member, lookupCargo, false)).toBe(false);
  });

  it("NON-VACUITY: the delegate's offered set covers more than one fixture", () => {
    const offered = FIXTURES.filter(
      (f) => !memberProvisionBlocked(f.member as unknown as Member, lookupCargo, false),
    );
    expect(offered.length).toBeGreaterThan(1);
    // everyone outside the CEL and Admins is in it, whatever they hold
    expect(offered.map((f) => f.name)).toContain("direct roleIds");
    expect(offered.map((f) => f.name)).toContain("granting director");
    expect(offered.map((f) => f.name)).not.toContain("provisioned + power cargo");
    expect(offered.map((f) => f.name)).not.toContain("unreadable cargo id");
  });
});
