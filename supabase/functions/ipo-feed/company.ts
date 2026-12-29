// Company figures from Upstox's Fundamentals API, in the app's own shape. No network here (tested in src/lib/ipo.test.ts).

export type Point = [period: string, value: number];

/** ₹ crore unless noted. Newest period first. Empty = the source has nothing. */
export interface CompanyFacts {
  about: string | null;
  basis: "consolidated" | "standalone";
  revenue: Point[];
  operatingProfit: Point[];
  netProfit: Point[];
  operatingCash: Point[];
  assets: Point[];
  liabilities: Point[];
  /** % held by promoters. */
  promoters: Point[];
  ratios: { name: string; company: number | null; sector: number | null }[];
}

type Raw = any;
const points = (list: Raw, field = "value"): Point[] =>
  (Array.isArray(list) ? list : [])
    .filter((h: Raw) => typeof h?.period === "string" && h[field] != null && h[field] !== "" && Number.isFinite(Number(h[field])))
    .map((h: Raw) => [h.period, Number(h[field])] as Point)
    .slice(0, 5);
const category = (list: Raw, name: string) => points((Array.isArray(list) ? list : []).find((x: Raw) => x?.category === name)?.history);
const ratio = (v: Raw): number | null => {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[%,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

export interface CompanyAnswers { profile: Raw; income: Raw; balance: Raw; cash: Raw; holdings: Raw; ratios: Raw; basis: "consolidated" | "standalone" }

/** null when the source knows nothing useful about the company (common before it lists). */
export function readCompany(a: CompanyAnswers): CompanyFacts | null {
  const facts: CompanyFacts = {
    about: typeof a.profile?.company_profile === "string" && a.profile.company_profile.trim() ? a.profile.company_profile.trim().slice(0, 1500) : null,
    basis: a.basis,
    revenue: category(a.income?.income_statement, "revenue"),
    operatingProfit: category(a.income?.income_statement, "operating_profit"),
    netProfit: category(a.income?.income_statement, "net_profit"),
    operatingCash: category(a.cash?.cash_flow, "operating"),
    assets: points(a.balance?.history, "total_asset"),
    liabilities: points(a.balance?.history, "total_liability"),
    promoters: category(a.holdings, "promoters"),
    ratios: (Array.isArray(a.ratios) ? a.ratios : [])
      .filter((r: Raw) => typeof r?.name === "string")
      .map((r: Raw) => ({ name: r.name, company: ratio(r.company_value), sector: ratio(r.sector_value) }))
      .filter((r) => r.company != null)
      .slice(0, 10),
  };
  return facts.about || facts.revenue.length || facts.ratios.length || facts.assets.length ? facts : null;
}
