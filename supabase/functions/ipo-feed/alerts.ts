// Which IPO dates are worth telling someone about. Shared by the app's bell and the phone alerts sent by index.ts.
import type { MarketIpo } from "./core.ts";
import type { GmpSheet } from "./gmp.ts";

export interface MyIpo { name: string; symbol?: string | null; status: string }

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["ipo", "ltd", "limited", "the", "sme"].includes(w))
    .join(" ");

/** Your application for this IPO, matched on symbol, else on the exact company name (never on a partial one). */
export function myApplication<T extends MyIpo>(i: MarketIpo, mine: T[]): T | null {
  const sym = i.symbol?.toUpperCase();
  const bySymbol = sym ? mine.find((a) => a.symbol?.toUpperCase() === sym) : undefined;
  if (bySymbol) return bySymbol;
  const name = plain(i.name);
  return mine.find((a) => !(sym && a.symbol) && name !== "" && plain(a.name) === name) ?? null;
}

/** This IPO's row in the premium table: same top price, and the same name (or one that only adds words at the end). */
export function gmpFor(i: MarketIpo, sheet: GmpSheet) {
  const mine = plain(i.name);
  if (!mine || !i.priceMax) return null;
  return (
    sheet.rows.find((r) => {
      const name = plain(r.name);
      return r.price === i.priceMax && !!name && (name === mine || name.startsWith(`${mine} `) || mine.startsWith(`${name} `));
    }) ?? null
  );
}

const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export interface IpoAlert { key: string; title: string; body: string; date: string; yours: boolean }

/** `sme`: also tell about SME issues you haven't applied for (there are many). Yours are always included. */
export function ipoAlerts(ipos: MarketIpo[], mine: MyIpo[], today: string, sme = false): IpoAlert[] {
  const tomorrow = shift(today, 1);
  const out: IpoAlert[] = [];
  const add = (i: MarketIpo, what: string, date: string, title: string, body: string, yours: boolean) => out.push({ key: `ipo:${i.id}:${what}:${date}`, title, body, date, yours });
  for (const i of ipos) {
    const app = myApplication(i, mine);
    const when = (d: string) => (d === today ? "today" : "tomorrow");
    if (app) {
      if (app.status === "applied" && i.allotmentDate && i.allotmentDate <= today && i.allotmentDate >= shift(today, -7))
        add(i, "allotment", i.allotmentDate, `${i.name}: check your allotment`, "Allotment is due. Look on the registrar's website, then update your status.", true);
      if (["applied", "allotted"].includes(app.status) && i.listingPrice == null && (i.listingDate === today || i.listingDate === tomorrow))
        add(i, "listing", i.listingDate, `${i.name} is expected to list ${when(i.listingDate)}`, app.status === "allotted" ? "You have shares in this one." : "Update your status if you got shares.", true);
      continue;
    }
    if (i.type === "sme" && !sme) continue;
    if (i.status === "listed" || i.status === "closed") continue;
    if (i.closeDate === today || i.closeDate === tomorrow) add(i, "closing", i.closeDate, `${i.name} IPO closes ${when(i.closeDate)}`, "You haven't marked this one as applied.", false);
    else if (i.openDate === today || i.openDate === tomorrow) add(i, "opening", i.openDate, `${i.name} IPO opens ${when(i.openDate)}`, i.closeDate ? `Bidding runs until ${i.closeDate.split("-").reverse().join("-")}.` : "", false);
  }
  return out.sort((a, b) => Number(b.yours) - Number(a.yours) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
