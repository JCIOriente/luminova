import { describe, expect, it } from "vitest";
import { BUILT_IN_ROLE_PERMS } from "@luminova/types/role-definition";
import type { PermissionCode } from "@luminova/types";
import { syncMemberClaims, type ClaimsSyncDeps } from "./claims-sync/sync.js";
import type { LiveBuiltInRoleDoc } from "./claims-sync/resolve-member-perms.js";
import { issueInvite, type InviteDeps, type ProvisionUser } from "./issue-member-invite.js";
import { readOrdinaryPerms } from "./ordinary-perms.js";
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

function world(memberRoleDocs: LiveBuiltInRoleDoc[] = []) {
  const member: Record<string, unknown> = { name: "Ana", email: EMAIL, active: true };
  const users = new Map<string, ProvisionUser>();
  const invites = new Map<string, InviteDoc>();
  const passwords = new Map<string, string>();
  const byUid = (uid: string) => [...users.values()].find((u) => u.uid === uid) ?? null;

  const claims: ClaimsSyncDeps = {
    getRoleDocsByBuiltInKeys: async (keys) =>
      memberRoleDocs.filter((doc) => keys.includes(doc.builtInKey)),
    getRolesByIds: async () => [],
    getPosition: async () => null,
    getAssignerClaims: async () => ({ roles: [], perms: [] }),
    getExistingClaims: async (uid) => ({ roles: [], ...byUid(uid)?.customClaims }),
    setClaims: async (uid, next) => {
      const user = byUid(uid);
      if (user) user.customClaims = { ...next };
    },
  };

  const issue: InviteDeps = {
    getMember: async () => member,
    getUserByEmail: async (email) => users.get(email) ?? null,
    getUserByUid: async (uid) => byUid(uid),
    createUser: async (email) => {
      const user: ProvisionUser = { uid: "u1", email };
      users.set(email, user);
      return user;
    },
    setClaims: async (uid, next) => {
      const user = byUid(uid);
      if (user) user.customClaims = { ...next };
    },
    linkUid: async (_memberId, uid) => {
      member.uid = uid;
    },
    commitInvite: async ({ tokenHash, invite }) => {
      invites.set(tokenHash, { ...invite, status: "pending" });
    },
    now: () => NOW,
    getPositionGrants: async () => null,
    getOrdinaryPerms: () => readOrdinaryPerms(claims),
  };

  const redeem: RedeemDeps = {
    now: () => NOW,
    gate: createRateGate(),
    getInvite: async (hash) => invites.get(hash) ?? null,
    getMember: async () => member,
    getUserByUid: async (uid) => byUid(uid),
    getPositionGrants: async () => null,
    getOrdinaryPerms: () => readOrdinaryPerms(claims),
    claimInvite: async () => ({ claimed: true, status: "used" }),
    markInviteFailed: async () => {},
    setPassword: async (uid, password) => {
      passwords.set(uid, password);
    },
  };

  /** What onMemberWritten does after issueInvite writes the uid. */
  const sync = () => syncMemberClaims(claims, { uid: member.uid as string }, "2026");

  return { issue, redeem, sync, byUid, passwords };
}

const memberDoc = (permissions: PermissionCode[]): LiveBuiltInRoleDoc => ({
  builtInKey: "Member",
  permissions,
  live: true,
});

describe("a delegate-issued link onboards the person it was issued for", () => {
  it.each([
    ["no Member role doc (seed perms)", []],
    ["the seeded Member role doc", [memberDoc(BUILT_IN_ROLE_PERMS.Member)]],
    [
      "a Member role doc the chapter widened",
      [memberDoc([...BUILT_IN_ROLE_PERMS.Member, "read:Ally"])],
    ],
  ])("first access and later recovery, with %s", async (_label, docs) => {
    const { issue, redeem, sync, byUid, passwords } = world(docs);

    const first = await issueInvite(issue, "m1", "delegate-uid", false);
    await sync();
    expect(byUid("u1")?.customClaims?.perms).not.toEqual([]);
    await expect(
      redeemInviteFor(redeem, { token: first.token, password: PASSWORD }),
    ).resolves.toMatchObject({ ok: true });

    const second = await issueInvite(issue, "m1", "delegate-uid", false);
    await expect(
      redeemInviteFor(redeem, { token: second.token, password: "Fghij2" }),
    ).resolves.toMatchObject({ ok: true });
    expect(passwords.get("u1")).toBe("Fghij2");
  });
});
