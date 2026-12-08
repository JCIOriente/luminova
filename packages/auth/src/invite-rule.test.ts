import { describe, expect, it } from "vitest";
import { cargoProtection, overridesGrantAdmin } from "./invite-rule.js";

describe("cargoProtection", () => {
  const cel = { category: "CEL", grants: [] };
  const director = { category: "JDL", grants: ["Membership" as const, "Treasury" as const] };

  it("protects the CEL by category, whatever it grants", () => {
    expect(cargoProtection([director, cel])).toBe("executive-committee");
  });

  it("protects an Admin cargo outside the CEL", () => {
    expect(cargoProtection([{ category: "JDL", grants: ["Admin"] }])).toBe("admin");
  });

  it.each([null, { category: "", grants: [] }, { category: "cel", grants: [] }])(
    "fails closed on %j",
    (cargo) => {
      expect(cargoProtection([director, cargo])).toBe("cargo-unreadable");
    },
  );

  it("leaves every other cargo open, however much it grants", () => {
    expect(cargoProtection([])).toBeNull();
    expect(cargoProtection([director, { category: "Comision", grants: [] }])).toBeNull();
  });
});

describe("overridesGrantAdmin", () => {
  it("is true only for an unrevoked manage:all grant", () => {
    expect(overridesGrantAdmin({ grant: ["manage:all"] })).toBe(true);
    expect(overridesGrantAdmin({ grant: ["manage:all"], revoke: ["manage:all"] })).toBe(false);
    expect(overridesGrantAdmin({ grant: ["manage:Member"] })).toBe(false);
    expect(overridesGrantAdmin(null)).toBe(false);
  });
});
