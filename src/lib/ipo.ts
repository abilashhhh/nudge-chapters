// Live IPO list (Markets → IPOs): matching it to your own applications, filtering, what-if profit and plain pointers.
// Market data comes from the `ipo-feed` Edge Function; your applications stay in ipo_applications and are never
// created or changed from market data without you pressing a button.

import type { MarketIpo } from "../../supabase/functions/ipo-feed/core";
import { diffDays } from "./dates";
import type { IpoApplication } from "./types";

export type { MarketIpo };
export type LiveIpo = MarketIpo & { checkedAt: string };

export interface IpoFeed {
  configured: boolean;
  /** When the whole list was last read from the source without a problem. */
  okAt: string | null;
  error: string | null;
  ipos: LiveIpo[];
  /** Times subscribed, one reading a day: [day, times]. */
  days: Record<string, [string, number][]>;
}

export type Stage = "open" | "upcoming" | "closed";

/** Open, upcoming or closed today. The dates win over a saved status, so an old copy never calls a shut issue open. */
export function stageOf(i: MarketIpo, today: string): Stage {
  if (i.status === "closed" || i.status === "listed") return "closed";
  if (i.closeDate && i.closeDate < today) return "closed";
  return i.status;
}

/** "Live" only while the last good read is recent; otherwise it is a saved copy. */
export const isFresh = (okAt: string | null, now: number) => !!okAt && now - Date.parse(okAt) < 65 * 60_000;

// ---------------------------------------------------------------- yours or not

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["ipo", "ltd", "limited", "the", "sme"].includes(w))
    .join(" ");

/** Your application for this IPO, matched on symbol, else on the exact company name (never on a partial one). */
export function myApplication(i: MarketIpo, mine: IpoApplication[]): IpoApplication | null {
  const sym = i.symbol?.toUpperCase();
  const bySymbol = sym ? mine.find((a) => a.symbol?.toUpperCase() === sym) : undefined;
  if (bySymbol) return bySymbol;
  const name = plain(i.name);
  return mine.find((a) => !(sym && a.symbol) && name !== "" && plain(a.name) === name) ?? null;
}

// ---------------------------------------------------------------- lots and money

/** Fewest lots you can apply for: SME issues usually need two or more. */
export const minLots = (i: MarketIpo) => (i.lotSize ? Math.max(1, Math.ceil((i.minQty ?? i.lotSize) / i.lotSize)) : 1);

/** Money needed for the smallest application at the top price, or null until price and lot size are out. */
export const minInvestment = (i: MarketIpo) => (i.lotSize && i.priceMax ? i.lotSize * minLots(i) * i.priceMax : null);

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface ProfitGuess {
  listingPrice: number;
  perShare: number;
  pct: number;
  gross: number;
  charges: number;
  net: number;
}

/**
 * Profit if every one of `shares` is allotted and sold on listing day at `price + premium`.
 * Charges: 0.1% securities tax on the sale, exchange and SEBI fees with 18% GST, plus `flat` for the broker and demat.
 * Income tax is left out.
 */
export function guessProfit(price: number, premium: number, shares: number, flat: number): ProfitGuess {
  const listingPrice = Math.max(0, r2(price + premium));
  const value = listingPrice * shares;
  const gross = r2((listingPrice - price) * shares);
  const charges = shares > 0 ? r2(value * 0.001 + value * (0.0000307 + 0.000001) * 1.18 + flat) : 0;
  return { listingPrice, perShare: r2(listingPrice - price), pct: price > 0 ? ((listingPrice - price) / price) * 100 : 0, gross, charges, net: r2(gross - charges) };
}

// ---------------------------------------------------------------- finding them

export interface IpoQuery {
  stage: Stage;
  text: string;
  type: "all" | "mainboard" | "sme";
  mine: "all" | "yes" | "no";
  sort: "date" | "subscription" | "size" | "minimum";
}

export function findIpos(list: LiveIpo[], q: IpoQuery, mine: IpoApplication[], today: string): { ipo: LiveIpo; app: IpoApplication | null }[] {
  const needle = q.text.trim().toLowerCase();
  const far = q.stage === "upcoming" ? "9999" : "0000";
  const date = (i: LiveIpo) => (q.stage === "upcoming" ? i.openDate : i.closeDate) ?? far;
  // Biggest first; unknown always last.
  const down = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1);
  return list
    // A search looks everywhere, so you don't have to know whether it has closed.
    .filter((i) => (needle ? `${i.name} ${i.symbol ?? ""} ${i.industry ?? ""}`.toLowerCase().includes(needle) : stageOf(i, today) === q.stage))
    .filter((i) => q.type === "all" || i.type === q.type)
    .map((ipo) => ({ ipo, app: myApplication(ipo, mine) }))
    .filter((x) => q.mine === "all" || (q.mine === "yes") === !!x.app)
    .sort((x, y) => {
      const a = x.ipo;
      const b = y.ipo;
      if (q.sort === "subscription") return down(a.subscription, b.subscription);
      if (q.sort === "size") return down(a.issueSize, b.issueSize);
      if (q.sort === "minimum") return (minInvestment(a) ?? Infinity) - (minInvestment(b) ?? Infinity) || 0;
      const d = date(a) < date(b) ? -1 : date(a) > date(b) ? 1 : 0;
      return q.stage === "closed" ? -d : d;
    });
}

// ---------------------------------------------------------------- pointers

export interface Pointers {
  good: string[];
  watch: string[];
  unknown: string[];
}

const times = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })} times`;

/** Plain observations from the figures we actually have. No score and no "buy": the business itself isn't checked. */
export function pointers(i: MarketIpo, today: string): Pointers {
  const good: string[] = [];
  const watch: string[] = [];
  const stage = stageOf(i, today);
  const s = i.subscription;
  if (s != null && stage !== "upcoming") {
    const lastDay = stage === "open" && i.closeDate != null && diffDays(today, i.closeDate) <= 0;
    if (s >= 1) good.push(`Subscribed ${times(s)}, so there are bids for every share on offer.`);
    else if (stage === "closed") watch.push(`Only ${times(s)} subscribed when bidding ended, so demand was weak.`);
    else if (lastDay) watch.push(`Last day, and only ${times(s)} subscribed so far.`);
    if (s >= 10) watch.push("Far more bids than shares, so many people will get no allotment.");
  }
  if (i.type === "sme") {
    watch.push("SME issue: smaller company, lighter disclosure rules and fewer buyers when you want to sell.");
    if (minLots(i) > 1) watch.push(`You must apply for at least ${minLots(i)} lots.`);
  } else good.push("Mainboard issue: stricter listing rules than an SME issue.");
  if (i.issueSize != null && i.issueSize < 50) watch.push("Small issue (under ₹50 crore), so the price can swing sharply after listing.");
  if (i.rhpUrl) good.push("The final prospectus is out, so you can check the numbers yourself.");
  else if (stage === "open") watch.push("The final prospectus link isn't in our source. Read it on the exchange website before you apply.");
  if (i.priceMax != null && i.listingPrice != null) {
    const pct = ((i.listingPrice - i.priceMax) / i.priceMax) * 100;
    (pct >= 0 ? good : watch).push(`Listed at ${pct >= 0 ? "a gain" : "a loss"} of ${Math.abs(pct).toFixed(1)}% against the top price.`);
  }
  return {
    good,
    watch,
    unknown: ["Sales and profit growth", "Debt and cash flow", "Price compared with similar listed companies", "Promoters and their holding", "Fresh issue against shares sold by existing owners"],
  };
}
