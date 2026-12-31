import { describe, expect, it } from "vitest";
import { amfiNavs, mergeNavs, mfapiNavs } from "../../supabase/functions/market-prices/nav";

const amfi = { data: { nav_groups: [{ historical_records: [{ date: "2026-12-29", nav: 55.474 }, { date: "2026-12-30", nav: 54.664 }] }] } };
const mfapi = { data: [{ date: "24-12-2026", nav: "55.87000" }, { date: "23-12-2026", nav: "56.06600" }] };

describe("fund NAVs from two sources", () => {
  it("takes AMFI's newer NAV when mfapi.in is behind", () => {
    expect(mergeNavs(amfiNavs(amfi), mfapiNavs(mfapi)).at(-1)).toEqual(["2026-12-30", 54.664]);
  });
  it("still works when either source has nothing", () => {
    const none = amfiNavs({ message: "No records to display" });
    expect(none).toEqual([]);
    expect(mergeNavs(none, mfapiNavs(mfapi)).at(-1)).toEqual(["2026-12-24", 55.87]);
    expect(mergeNavs(amfiNavs(amfi), mfapiNavs(null))).toHaveLength(2);
  });
  it("keeps one row a day, AMFI's, oldest first, and drops bad rows", () => {
    expect(mergeNavs([["2026-12-24", 2]], [["2026-12-24", 1], ["2026-12-23", 1]])).toEqual([["2026-12-23", 1], ["2026-12-24", 2]]);
    expect(mfapiNavs({ data: [{ date: "24-12-2026", nav: "0" }, { date: "bad", nav: "5" }] })).toEqual([]);
  });
});
