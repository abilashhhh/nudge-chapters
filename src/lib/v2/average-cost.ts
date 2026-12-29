import type { InvestmentPosition } from "@/lib/engine/ledger";

/**
 * Average price paid for everything held now. `avg_cost` is only the price of the units held when tracking
 * began, so once purchases or sales are recorded the average comes from the whole position.
 */
export function averageCost(p: Pick<InvestmentPosition, "units" | "invested"> & { investment: Pick<InvestmentPosition["investment"], "units" | "avg_cost"> }): number | null {
  const { units, avg_cost } = p.investment;
  if (avg_cost != null && (p.units === units || !(p.invested > 0))) return avg_cost;
  return p.units ? p.invested / p.units : (avg_cost ?? null);
}
