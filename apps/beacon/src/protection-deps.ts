import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreClaimsDeps } from "./claims-sync/firestore-deps.js";
import { resolveMemberPerms } from "./claims-sync/resolve-member-perms.js";
import { logError } from "./firestore-util.js";
import type { ProtectionDeps } from "./invite-protection.js";
import { readCargo } from "./read-position-grants.js";

export function firestoreProtectionDeps(db: Firestore, auth: Auth): ProtectionDeps {
  return {
    getCargo: (cargoId) => readCargo(db, cargoId, logError),
    // A fresh instance per call: its role-doc memo must not outlive one decision.
    getEffectivePerms: (roles, roleIds, overrides) =>
      resolveMemberPerms(firestoreClaimsDeps(db, auth), roles, roleIds, overrides),
  };
}
