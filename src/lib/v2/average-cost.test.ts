import { describe, expect, it } from "vitest";
import { averageCost } from "./average-cost";

describe("averageCost", () => {
  it("covers SIPs bought after tracking began, not only the first purchase", () => {
    expect(averageCost({ units: 90.001, invested: 4999.94, investment: { units: 17.79, avg_cost: 56.208 } })).toBeCloseTo(55.554, 3);
  });
  it("keeps the typed average until something is bought or sold", () => {
    expect(averageCost({ units: 10, invested: 34_250, investment: { units: 10, avg_cost: 3420 } })).toBe(3420);
  });
  it("falls back when there is no typed average, or nothing held", () => {
    expect(averageCost({ units: 4, invested: 100, investment: { units: 4, avg_cost: null } })).toBe(25);
    expect(averageCost({ units: 0, invested: 0, investment: { units: 10, avg_cost: null } })).toBeNull();
  });
});
