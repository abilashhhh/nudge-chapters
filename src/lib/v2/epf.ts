import { epfCreditsBetween, type InvestmentPosition } from "@/lib/engine/ledger";
import type { Investment, ISODate, Transaction } from "@/lib/types";

/** EPF and PPF: a balance that only grows by interest, so money leaving it is a withdrawal and never a loss. */
export const isProvident = (type: string) => type === "epf" || type === "ppf";

export interface ProvidentFigures {
  /** Everything that ever went in, before withdrawals. */
  putIn: number;
  takenOut: number;
  interest: number;
  balance: number;
  /** The part of the balance in the pension scheme. */
  pension: number;
}

/** put in − taken out + interest = balance. The engine's `invested` is already net of withdrawals. */
export function providentFigures(p: InvestmentPosition, txs: Transaction[], today: ISODate): ProvidentFigures {
  const takenOut = txs.filter((t) => t.investment_id === p.investment.id && t.type === "invest_sell" && t.date <= today).reduce((s, t) => s + t.amount, 0);
  return { putIn: p.invested + takenOut, takenOut, interest: p.gain, balance: p.value, pension: Math.min(p.value, p.investment.pension_balance ?? 0) };
}

export function sumProvident(list: ProvidentFigures[]): ProvidentFigures {
  const out: ProvidentFigures = { putIn: 0, takenOut: 0, interest: 0, balance: 0, pension: 0 };
  for (const f of list) for (const k of Object.keys(out) as (keyof ProvidentFigures)[]) out[k] += f[k];
  return out;
}

/**
 * What an EPF entry should save when a newer balance is typed in. Monthly credits are counted from the balance
 * date, so the ones up to the new date move into the saved "put in"; otherwise they would turn into interest.
 */
export function epfBalanceUpdate(inv: Investment, value: number, date: ISODate): Partial<Investment> {
  const patch: Partial<Investment> = { current_value: value, value_as_of: date };
  if (inv.type !== "epf") return patch;
  const from = inv.value_as_of ?? inv.track_from;
  const credits = date >= from ? epfCreditsBetween(from, date) : -epfCreditsBetween(date, from);
  if (credits) patch.invested_amount = inv.invested_amount + credits * (inv.employee_contribution + inv.employer_contribution);
  return patch;
}
