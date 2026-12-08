import { describe, expect, it } from "vitest";
import type { PermissionCode, TermPositions } from "@luminova/types";
import { syncMemberClaims, type ClaimsSyncDeps } from "./claims-sync/sync.js";
import type { LiveBuiltInRoleDoc } from "./claims-sync/resolve-member-perms.js";
import { issueInvite, type InviteDeps, type ProvisionUser } from "./issue-member-invite.js";
import { resolveMemberPerms } from "./claims-sync/resolve-member-perms.js";
import type { Cargo } from "@luminova/auth/invite-rule";
import type { ProtectionDeps } from "./invite-protection.js";
import {
  createRateGate,
  redeemInviteFor,
  type InviteDoc,
  type RedeemDeps,
} from "./redeem-invite.js";

// Issue, claims-sync, redeem, over ONE shared state. Each half has its own unit tests with
// hand-written claims; only this file feeds redemption the claims claims-sync really mints.

const NOW = 1_700_000_000_000;
const EMAIL = "ana@jci.bo";
const PASSWORD = "Abcde1";

const CARGOS: Record<string, Cargo> = {
  presidente: { category: "CEL", grants: ["Admin"] },
  tesorero: { category: "CEL", grants: ["Treasury"] },
  "cel-sin-permisos": { category: "CEL", grants: [] },
  "director-sin-permisos": { category: "JDL", grants: [] },
  "director-con-permisos": { category: "JDL", grants: ["ProjectManager", "Membership"] },
  comision: { category: "Comision", grants: ["ActivityManager"] },
  "admin-fuera-del-cel": { category: "JDL", grants: ["Admin"] },
};

const ROLES: Record<string, PermissionCode[]> = {
  custom: ["manage:Lead", "update:BoardSeat"],
  superuser: ["manage:all"],
};

const seat = (cargoId: string, term = "2026"): Record<string, TermPositions> => ({
  [term]: { cargoId, comisionIds: [], assignedBy: "admin-uid" },
});

function world(shape: Record<string, unknown> = {}, roleDocs: LiveBuiltInRoleDoc[] = []) {
  const member: Record<string, unknown> = { name: "Ana", email: EMAIL, active: true, ...shape };
  const users = new Map<string, ProvisionUser>();
  const invites = new Map<string, InviteDoc>();
  const passwords = new Map<string, string>();
  const byUid = (uid: string) => [...users.values()].find((u) => u.uid === uid) ?? null;

  const setClaims = async (uid: string, next: object) => {
    const user = byUid(uid);
    if (user) user.customClaims = { ...next };
  };

  const claims: ClaimsSyncDeps = {
    getRoleDocsByBuiltInKeys: async (keys) =>
      roleDocs.filter((doc) => keys.includes(doc.builtInKey)),
    getRolesByIds: async (ids) =>
      ids.flatMap((id) => (ROLES[id] ? [{ permissions: ROLES[id] }] : [])),
    getPosition: async (id) => (CARGOS[id] ? { grants: [...CARGOS[id].grants] } : null),
    getAssignerClaims: async () => ({ roles: ["Admin"], perms: ["manage:all"] }),
    getExistingClaims: async (uid) => ({ roles: [], ...byUid(uid)?.customClaims }),
    setClaims,
  };

  const guards: ProtectionDeps = {
    getCargo: async (id) => CARGOS[id] ?? null,
    getEffectivePerms: (roles, roleIds, overrides) =>
      resolveMemberPerms(claims, roles, roleIds, overrides),
  };

  const issue: InviteDeps = {
    ...guards,
    getMember: async () => member,
    getUserByEmail: async (email) => users.get(email) ?? null,
    getUserByUid: async (uid) => byUid(uid),
    createUser: async (email) => {
      const user: ProvisionUser = { uid: "u1", email };
      users.set(email, user);
      return user;
    },
    setClaims,
    linkUid: async (_memberId, uid) => {
      member.uid = uid;
    },
    commitInvite: async ({ tokenHash, invite }) => {
      invites.set(tokenHash, { ...invite, status: "pending" });
    },
    now: () => NOW,
  };

  const redeem: RedeemDeps = {
    ...guards,
    now: () => NOW,
    gate: createRateGate(),
    getInvite: async (hash) => invites.get(hash) ?? null,
    getMember: async () => member,
    getUserByUid: async (uid) => byUid(uid),
    claimInvite: async () => ({ claimed: true, status: "used" }),
    markInviteFailed: async () => {},
    setPassword: async (uid, password) => {
      passwords.set(uid, password);
    },
  };

  /** What onMemberWritten does after any member write. */
  const sync = () =>
    syncMemberClaims(
      claims,
      {
        uid: member.uid as string,
        positions: member.positions as Record<string, TermPositions> | undefined,
        roleIds: member.roleIds as string[] | undefined,
        permissionOverrides: member.permissionOverrides as
          { grant: PermissionCode[]; revoke: PermissionCode[] } | undefined,
      },
      "2026",
    );

  return { member, issue, redeem, sync, byUid, passwords };
}

const redeemWith = (deps: RedeemDeps, token: string, password = PASSWORD) =>
  redeemInviteFor(deps, { token, password });

// THE RULE: a create:MemberLogin delegate may invite anyone except the CEL and Admins.
// A new role, cargo grant or permission must never need an edit here.
describe("a delegate-issued link onboards everyone outside the CEL and Admins", () => {
  it.each<[string, Record<string, unknown>]>([
    ["a plain member", {}],
    ["a director with no grants", { positions: seat("director-sin-permisos") }],
    ["a director whose cargo grants roles", { positions: seat("director-con-permisos") }],
    ["a commission seat with grants", { positions: seat("comision") }],
    ["a custom role", { roleIds: ["custom"] }],
    [
      "a per-member override",
      { permissionOverrides: { grant: ["checkIn:Attendance"], revoke: [] } },
    ],
  ])("first access and later recovery for %s", async (_label, shape) => {
    const { issue, redeem, sync, passwords } = world(shape);

    const first = await issueInvite(issue, "m1", "delegate-uid", false);
    await sync();
    await expect(redeemWith(redeem, first.token)).resolves.toMatchObject({ ok: true });

    const second = await issueInvite(issue, "m1", "delegate-uid", false);
    await expect(redeemWith(redeem, second.token, "Fghij2")).resolves.toMatchObject({ ok: true });
    expect(passwords.get("u1")).toBe("Fghij2");
  });

  it("recovers a Scanner, whatever the Scanner role holds", async () => {
    const { issue, redeem, sync, byUid } = world({}, [
      { builtInKey: "Scanner", permissions: ["checkIn:Attendance", "manage:Lead"], live: true },
    ]);
    await issueInvite(issue, "m1", "admin-uid", true);
    const user = byUid("u1");
    if (user) user.customClaims = { roles: ["Member", "Scanner"] };
    await sync();

    const link = await issueInvite(issue, "m1", "delegate-uid", false);
    await expect(redeemWith(redeem, link.token)).resolves.toMatchObject({ ok: true });
  });
});

const PROTECTED: [string, Record<string, unknown>, string][] = [
  ["the president", { positions: seat("presidente") }, "executive-committee-requires-admin"],
  ["a CEL treasurer", { positions: seat("tesorero") }, "executive-committee-requires-admin"],
  [
    "a CEL cargo with no grants",
    { positions: seat("cel-sin-permisos") },
    "executive-committee-requires-admin",
  ],
  [
    "a CEL cargo from a past term",
    { positions: seat("tesorero", "2019") },
    "executive-committee-requires-admin",
  ],
  [
    "an Admin cargo outside the CEL",
    { positions: seat("admin-fuera-del-cel") },
    "admin-account-requires-admin",
  ],
  ["an Admin custom role", { roleIds: ["superuser"] }, "admin-account-requires-admin"],
  [
    "an Admin override",
    { permissionOverrides: { grant: ["manage:all"], revoke: [] } },
    "admin-account-requires-admin",
  ],
  ["an unreadable cargo", { positions: seat("ghost") }, "cargo-unreadable-requires-admin"],
];

describe("the CEL and Admins are invited by Admins only", () => {
  it.each(PROTECTED)("refuses to ISSUE for %s", async (_label, shape, reason) => {
    const { issue } = world(shape);
    await expect(issueInvite(issue, "m1", "delegate-uid", false)).rejects.toMatchObject({
      details: { reason },
    });
  });

  it.each(PROTECTED)("refuses a link already sent once they become %s", async (_label, shape) => {
    const { member, issue, redeem, sync } = world();
    const link = await issueInvite(issue, "m1", "delegate-uid", false);
    Object.assign(member, shape);
    await sync();
    await expect(redeemWith(redeem, link.token)).rejects.toMatchObject({
      details: { reason: "invite-member-now-privileged" },
    });
  });

  it.each([
    ["the Admin role", { roles: ["Member", "Admin"] }],
    ["manage:all", { roles: ["Member"], perms: ["manage:all"] }],
    ["unreadable roles", { roles: "Admin" }],
  ])("refuses an account whose claims carry %s on a clean member doc", async (_label, held) => {
    const { issue, byUid } = world();
    await issueInvite(issue, "m1", "admin-uid", true);
    const user = byUid("u1");
    if (user) user.customClaims = held;
    await expect(issueInvite(issue, "m1", "delegate-uid", false)).rejects.toMatchObject({
      details: { reason: "admin-account-requires-admin" },
    });
  });

  it.each(PROTECTED)("lets an Admin invite %s", async (_label, shape) => {
    const { issue, redeem, sync } = world(shape);
    const link = await issueInvite(issue, "m1", "admin-uid", true);
    await sync();
    await expect(redeemWith(redeem, link.token)).resolves.toMatchObject({ ok: true });
  });
});
