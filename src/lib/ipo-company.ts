// Turns a company's published figures into a plain assessment. Fixed rules, the same for every company, each one shown
// with its number. Not a prediction and not advice: it says what the figures look like, never "buy".

import type { CompanyFacts, Point } from "../../supabase/functions/ipo-feed/company";
import type { MarketIpo } from "./ipo";

export type { CompanyFacts };

export interface Check { ok: boolean; text: string }
export type Verdict = { label: string; tone: "ok" | "warn" | "danger" | "none"; why: string };

export interface Assessment {
  checks: Check[];
  /** The long-term view: how the business looks on its published figures. */
  business: Verdict;
  valuation: Verdict;
  /** Short-term: how strong the bidding was. Never based on grey market prices. */
  listing: Verdict;
}

const pct = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
/** Growth a year across the periods we have (up to three years back). */
function growth(p: Point[]): { rate: number; from: string; to: string } | null {
  const last = p[0];
  const first = p[Math.min(3, p.length - 1)];
  const years = Math.min(3, p.length - 1);
  if (!last || !first || years < 1 || first[1] <= 0 || last[1] <= 0) return null;
  return { rate: (Math.pow(last[1] / first[1], 1 / years) - 1) * 100, from: first[0], to: last[0] };
}
const at = (p: Point[], period: string) => p.find((x) => x[0] === period)?.[1] ?? null;

export function assess(i: MarketIpo, c: CompanyFacts | null, closed: boolean): Assessment {
  const checks: Check[] = [];
  const add = (ok: boolean, text: string) => checks.push({ ok, text });
  // Lenders and insurers owe money by nature, and their cash flow means something else.
  const lender = /bank|financ|insur|nbfc|lending|credit/i.test(i.industry ?? "");
  const lossNow = c?.netProfit[0] ? c.netProfit[0][1] < 0 : false;
  if (c) {
    const sales = growth(c.revenue);
    if (sales) add(sales.rate >= 10, `Sales ${sales.rate >= 0 ? "grew" : "fell"} ${pct(Math.abs(sales.rate))} a year, ${sales.from} to ${sales.to}.`);
    if (c.netProfit[0]) {
      const g = growth(c.netProfit);
      if (lossNow) add(false, `Made a loss in ${c.netProfit[0][0]}.`);
      else if (g) add(g.rate >= 10, `Profit ${g.rate >= 0 ? "grew" : "fell"} ${pct(Math.abs(g.rate))} a year, ${g.from} to ${g.to}.`);
      else add(true, `Made a profit in ${c.netProfit[0][0]}.`);
      // Growth over several years can hide a bad last one.
      const [now, before] = c.netProfit;
      if (!lossNow && before && before[1] > 0 && now[1] < before[1]) add(false, `Profit fell ${pct((1 - now[1] / before[1]) * 100)} from ${before[0]} to ${now[0]}.`);
    }
    const [period, rev] = c.revenue[0] ?? [];
    const op = period ? at(c.operatingProfit, period) : null;
    if (!lender && op != null && rev && rev > 0) add((op / rev) * 100 >= 10, `Operating profit was ${pct((op / rev) * 100)} of sales in ${period}.`);
    if (!lender && c.operatingCash[0]) add(c.operatingCash[0][1] > 0, `Day-to-day business ${c.operatingCash[0][1] > 0 ? "brought in" : "used up"} cash in ${c.operatingCash[0][0]}.`);
    const a = c.assets[0];
    const l = a ? at(c.liabilities, a[0]) : null;
    if (!lender && a && l != null && a[1] > 0) {
      const own = a[1] - l;
      if (own <= 0) add(false, `Owed more than it owned in ${a[0]}.`);
      else add(l / own <= 1.5, `Owed ₹${(l / own).toFixed(1)} for every ₹1 of its own money in ${a[0]}. This counts everything it owes, not only loans.`);
    }
    const r = (n: string) => c.ratios.find((x) => x.name.toUpperCase() === n);
    const roe = r("ROE")?.company;
    if (roe != null) add(roe >= 15, `Return on owners' money (ROE) is ${pct(roe)}.`);
    const roce = r("ROCE")?.company;
    if (!lender && roce != null) add(roce >= 15, `Return on all money used (ROCE) is ${pct(roce)}.`);
    if (c.promoters[0]) add(c.promoters[0][1] >= 40, `Promoters held ${pct(c.promoters[0][1])} in ${c.promoters[0][0]}.`);
  }
  const passed = checks.filter((x) => x.ok).length;
  const share = checks.length ? passed / checks.length : 0;
  const tally = `${passed} of ${checks.length} checks passed.`;
  const business: Verdict =
    checks.length < 4
      ? { label: "Needs more research", tone: "none", why: "Too few published figures to judge the business. Read the prospectus." }
      : lossNow || share < 0.4
        ? { label: "High risk", tone: "danger", why: `${lossNow ? "The company is making a loss. " : ""}${tally}` }
        : share >= 0.75 && c!.revenue.length > 1
          ? { label: "Strong figures", tone: "ok", why: tally }
          : { label: "Mixed figures", tone: "warn", why: c!.revenue.length > 1 ? tally : `${tally} Under two years of sales to go by.` };

  const pe = c?.ratios.find((x) => x.name.toUpperCase() === "P/E");
  const valuation: Verdict =
    pe?.company == null || pe.sector == null || pe.sector <= 0 || pe.company <= 0
      ? { label: "Not known", tone: "none", why: "No price-to-earnings figure to compare with its sector." }
      : {
          ...(pe.company <= pe.sector ? { label: "Cheaper than its sector", tone: "ok" as const } : pe.company <= pe.sector * 1.3 ? { label: "Near its sector", tone: "warn" as const } : { label: "Costlier than its sector", tone: "danger" as const }),
          why: `Price is ${pe.company} times yearly earnings; its sector is at ${pe.sector}.`,
        };

  const s = i.subscription;
  const listing: Verdict =
    i.listingPrice != null
      ? { label: "Already listed", tone: "none", why: "The listing price is shown above." }
      : s == null
        ? { label: "Not known", tone: "none", why: "Bidding hasn't given a figure yet." }
        : !closed
          ? { label: "Too early to say", tone: "none", why: `Subscribed ${s} times so far. Most bids come on the last day.` }
          : s >= 10
            ? { label: "Strong demand, still a gamble", tone: "warn", why: `Subscribed ${s} times. Strong bidding doesn't promise a gain on listing day.` }
            : s >= 1
              ? { label: "Modest demand", tone: "warn", why: `Subscribed ${s} times.` }
              : { label: "Weak demand", tone: "danger", why: `Subscribed only ${s} times.` };
  return { checks, business, valuation, listing };
}

/**
 * One label for an IPO that can still be applied for. It sums up the published figures by the same rules for everyone;
 * it isn't personal advice and never uses the grey market premium. Null once bidding is over.
 */
export function quickView(i: MarketIpo, a: Assessment, closed: boolean): Verdict | null {
  if (closed) return null;
  const tally = `${a.checks.filter((x) => x.ok).length} of ${a.checks.length} checks passed`;
  if (a.business.tone === "none") return { label: "Not enough data", tone: "none", why: "" };
  if (a.business.tone === "danger") return { label: "High risk", tone: "danger", why: tally };
  if (a.business.tone === "warn") return { label: "Mixed", tone: "warn", why: tally };
  if (a.valuation.tone === "danger") return { label: "Mixed", tone: "warn", why: `${tally}, but costly` };
  if (i.type === "sme") return { label: "Mixed", tone: "warn", why: `${tally}, but SME shares are harder to sell` };
  return { label: "Worth a closer look", tone: "ok", why: tally };
}
