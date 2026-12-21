import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { lookupReference, lookupReferences } from "../crossref";
import { deniedReason, entitlementState, monthStart, pickEntitlement, remainingChecks, type EntitlementRow } from "../entitlement";

const now = new Date("2026-12-21T10:00:00Z");
const row = (over: Partial<EntitlementRow>): EntitlementRow => ({
  id: "e1",
  userId: "u1",
  publisherId: null,
  plan: "standard",
  status: "active",
  startsAt: new Date("2026-01-01T00:00:00Z"),
  expiresAt: null,
  checksPerMonth: null,
  ...over,
});

describe("entitlements", () => {
  it("knows when a grant is live", () => {
    expect(entitlementState(row({}), now)).toBe("live");
    expect(entitlementState(row({ expiresAt: new Date("2026-12-01T00:00:00Z") }), now)).toBe("expired");
    expect(entitlementState(row({ startsAt: new Date("2027-01-01T00:00:00Z") }), now)).toBe("not_started");
    expect(entitlementState(row({ status: "suspended" }), now)).toBe("suspended");
    expect(entitlementState(row({ status: "cancelled" }), now)).toBe("cancelled");
    expect(entitlementState(row({ status: "something else" }), now)).toBe("cancelled");
  });

  it("prefers the user's own grant, then an unlimited one", () => {
    const publisher = row({ id: "pub", userId: null, publisherId: "p1" });
    const own = row({ id: "own", checksPerMonth: 10 });
    const expired = row({ id: "old", expiresAt: new Date("2026-06-01T00:00:00Z") });
    expect(pickEntitlement([publisher, own, expired], now)?.id).toBe("own");
    expect(pickEntitlement([publisher, expired], now)?.id).toBe("pub");
    expect(pickEntitlement([row({ id: "metered", checksPerMonth: 5 }), row({ id: "open" })], now)?.id).toBe("open");
    expect(pickEntitlement([expired], now)).toBeNull();
  });

  it("explains a refusal", () => {
    expect(deniedReason([], now)).toBe("none");
    expect(deniedReason([row({ expiresAt: new Date("2026-06-01T00:00:00Z") })], now)).toBe("expired");
    expect(deniedReason([row({ status: "suspended" }), row({ status: "cancelled" })], now)).toBe("suspended");
  });

  it("meters by calendar month", () => {
    expect(monthStart(now).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(remainingChecks(null, 400)).toBeNull();
    expect(remainingChecks(20, 5)).toBe(15);
    expect(remainingChecks(20, 25)).toBe(0);
  });
});

const raw = "Rossi A, Bianchi B. A long study of membrane transport in yeast cells under stress. J Cell Biol. 2019;12:1-10.";
const work = (over: Record<string, unknown> = {}) => ({
  DOI: "10.1000/jcb.2019.001",
  title: ["A long study of membrane transport in yeast cells under stress"],
  "container-title": ["Journal of Cell Biology"],
  issued: { "date-parts": [[2019, 3]] },
  ...over,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("Crossref lookup", () => {
  it("confirms a reference by DOI", async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(async () => json({ message: work() }));
    const found = await lookupReference({ n: 1, raw, doi: "10.1000/jcb.2019.001" }, fetcher);
    expect(found).toMatchObject({ found: true, year: 2019, journal: "Journal of Cell Biology", retracted: false });
    expect(fetcher.mock.calls[0][0]).toBe("https://api.crossref.org/works/10.1000%2Fjcb.2019.001");
  });

  it("reports a DOI that belongs to another paper", async () => {
    const fetcher = async () => json({ message: work({ title: ["Quantum error correction below the surface code threshold"] }) });
    expect(await lookupReference({ n: 1, raw, doi: "10.1000/x" }, fetcher)).toMatchObject({ found: false, doiMismatch: true });
  });

  it("reports a DOI that was never registered, and a paper nobody holds", async () => {
    const fetcher = async (url: string) =>
      url.includes("doi.org") ? json({ responseCode: 100 }, 404) : url.includes("query.bibliographic") ? json({ message: { items: [] } }) : json({}, 404);
    expect(await lookupReference({ n: 1, raw, doi: "10.9999/made.up" }, fetcher)).toEqual({ found: false, doiUnknown: true });
    expect(await lookupReference({ n: 2, raw }, fetcher)).toEqual({ found: false });
  });

  it("finds a reference without a DOI by its text and sees retractions", async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(async () =>
      json({ message: { items: [work({ title: ["Something unrelated entirely"] }), work({ "updated-by": [{ type: "retraction" }] })] } }),
    );
    const found = await lookupReference({ n: 3, raw }, fetcher);
    expect(found).toMatchObject({ found: true, retracted: true, doi: "10.1000/jcb.2019.001" });
    expect(String(fetcher.mock.calls[0][0])).toContain("query.bibliographic=Rossi");
  });

  it("keeps going when Crossref fails", async () => {
    const results = await lookupReferences(
      [
        { n: 1, raw },
        { n: 2, raw },
      ],
      async () => {
        throw new Error("network");
      },
    );
    expect(results).toEqual([
      { n: 1, registry: { found: false, error: "Crossref could not be reached" } },
      { n: 2, registry: { found: false, error: "Crossref could not be reached" } },
    ]);
  });
});
