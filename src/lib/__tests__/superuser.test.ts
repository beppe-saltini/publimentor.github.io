import { describe, expect, it } from "vitest";
import { isSuperuser } from "../superuser";

describe("isSuperuser", () => {
  it("recognises the team's addresses whatever the capitals", () => {
    expect(isSuperuser("simona.fiorani@publimentor.com")).toBe(true);
    expect(isSuperuser("Simona.Fiorani@PubliMentor.com")).toBe(true);
  });

  it("does not recognise a look-alike domain, another account or no account", () => {
    expect(isSuperuser("simona.fiorani@pubimentor.com")).toBe(false);
    expect(isSuperuser("someone@example.org")).toBe(false);
    expect(isSuperuser(null)).toBe(false);
    expect(isSuperuser(undefined)).toBe(false);
  });
});
