import { describe, expect, it } from "vitest";
import { cargoProtection, claimsAreAdmin, readCargoIds } from "./invite-guards.js";

describe("readCargoIds", () => {
  it("yields nothing for a genuinely unseated member", () => {
    expect(readCargoIds({})).toEqual([]);
    expect(readCargoIds({ positions: null })).toEqual([]);
    expect(readCargoIds({ positions: {} })).toEqual([]);
    expect(readCargoIds({ positions: { "2026": { comisionIds: [] } } })).toEqual([]);
    expect(readCargoIds({ positions: { "2026": { cargoId: null } } })).toEqual([]);
  });

  it("reads EVERY term, not only the current one", () => {
    // syncMemberClaims reads positions[currentTermKey()] at TRIGGER time, so a future-term
    // seat is invisible today and mints on the UTC-year rollover.
    expect(
      readCargoIds({
        positions: { "2026": { cargoId: "presidente" }, "2027": { cargoId: "tesorero" } },
      }).sort(),
    ).toEqual(["presidente", "tesorero"]);
  });

  it("deduplicates a cargo held across terms", () => {
    expect(
      readCargoIds({ positions: { "2026": { cargoId: "x" }, "2027": { cargoId: "x" } } }),
    ).toEqual(["x"]);
  });

  it('yields "" — never nothing — for an unreadable shape', () => {
    // "" fails isSafeDocId at the port too, so the guard refuses. A malformed shape reading
    // as "no cargo" would be the guard's own bypass.
    expect(readCargoIds({ positions: "x" })).toEqual([""]);
    expect(readCargoIds({ positions: { "2026": "x" } })).toEqual([""]);
    expect(readCargoIds({ positions: { "2026": { cargoId: "" } } })).toEqual([""]);
    expect(readCargoIds({ positions: { "2026": { cargoId: 7 } } })).toEqual([""]);
    expect(readCargoIds({ positions: { "2026": { cargoId: "a/b" } } })).toEqual([""]);
    expect(readCargoIds({ positions: { "2026": { cargoId: ".." } } })).toEqual([""]);
    expect(readCargoIds({ positions: { "2026": { cargoId: "__x__" } } })).toEqual([""]);
  });
});

describe("cargoProtection", () => {
  const cel = { category: "CEL", grants: [] };
  const director = { category: "JDL", grants: ["Membership" as const, "Treasury" as const] };
  const admin = { category: "JDL", grants: ["Admin" as const] };

  it("protects the CEL by category, whatever it grants", () => {
    expect(cargoProtection([director, cel])).toBe("executive-committee");
  });

  it("protects an Admin cargo outside the CEL", () => {
    expect(cargoProtection([admin])).toBe("admin");
  });

  it("fails closed on a cargo that cannot be read", () => {
    expect(cargoProtection([director, null])).toBe("cargo-unreadable");
  });

  it("leaves every other cargo open, however much it grants", () => {
    expect(cargoProtection([])).toBeNull();
    expect(cargoProtection([director, { category: "Comision", grants: [] }])).toBeNull();
  });
});

describe("claimsAreAdmin", () => {
  // ABSENT is a genuine empty — the pre-existing roster has no claims. MALFORMED fails closed.
  it.each([
    ["undefined", undefined],
    ["empty object", {}],
    ["Member + Scanner", { roles: ["Member", "Scanner"] }],
    ["any other role", { roles: ["Member", "Treasury"], perms: ["manage:Member"] }],
    ["perms short of manage:all", { perms: ["update:BoardSeat", "create:MemberLogin"] }],
  ])("reads %s as not an Admin", (_label, claims) => {
    expect(claimsAreAdmin(claims)).toBe(false);
  });

  it.each([
    ["the Admin role", { roles: ["Member", "Admin"] }],
    ["manage:all", { perms: ["manage:all"] }],
    ["roles as a string", { roles: "Admin" }],
    ["perms as an object", { perms: {} }],
  ])("reads %s as an Admin", (_label, claims) => {
    expect(claimsAreAdmin(claims)).toBe(true);
  });
});
