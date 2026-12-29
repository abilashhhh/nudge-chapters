// Grey market premium from GMPwala's public home page (https://gmpwala.in/). Unofficial: SEBI doesn't recognise it and
// no exchange publishes it. No network here (tested in src/lib/ipo.test.ts).
//
// Only the home page is read, by the scheduler, at most twice an hour: their robots.txt allows it but not /api/.

export const GMP_URL = "https://gmpwala.in/";

export interface GmpSheet {
  /** When the site says it last updated the figures. */
  at: string;
  rows: { name: string; price: number | null; gmp: number | null }[];
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const strip = (h: string) =>
  h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
/** "₹45 (+55.56%)" → 45, "-₹3" → -3, "–" → null. */
const rupees = (t: string): number | null => {
  const m = t.replace(/,/g, "").match(/([-−–]?)\s*₹\s*([-−–]?)\s*(\d+(?:\.\d+)?)/);
  return m ? (m[1] || m[2] ? -1 : 1) * Number(m[3]) : null;
};

/** Throws when the page isn't in the shape we know: better no figure than a wrong one. */
export function readGmp(html: string, now: number): GmpSheet {
  const t = html.match(/GMP updated (\d{1,2}) ([A-Za-z]{3})[a-z]*,? (\d{1,2}):(\d{2}) IST/);
  const month = t ? MONTHS.indexOf(t[2].toLowerCase()) : -1;
  if (!t || month < 0) throw new Error("GMP page: no update time");
  const at = (year: number) => Date.UTC(year, month, Number(t[1]), Number(t[3]), Number(t[4])) - 5.5 * 3600_000;
  let when = at(new Date(now).getUTCFullYear());
  // A December page read in January.
  if (when > now + 864e5) when = at(new Date(now).getUTCFullYear() - 1);
  const table = [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]).find((x) => /Expected listing/.test(x));
  if (!table) throw new Error("GMP page: no table");
  const cells = (row: string, tag: string) => [...row.matchAll(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`, "g"))].map((m) => strip(m[0]));
  const trs = [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0]);
  const head = cells(trs[0] ?? "", "th");
  const [name, price, gmp] = ["IPO", "Price", "GMP"].map((h) => head.indexOf(h));
  if (name < 0 || price < 0 || gmp < 0) throw new Error("GMP page: columns changed");
  const rows = trs.slice(1).map((r) => cells(r, "td")).filter((c) => c[name]).map((c) => ({ name: c[name], price: rupees(c[price] ?? ""), gmp: rupees(c[gmp] ?? "") }));
  return { at: new Date(when).toISOString(), rows };
}
