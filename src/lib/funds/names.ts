/**
 * Reading mutual fund names and categories. No imports, so the daily data script
 * (scripts/fund-data.mjs) can use exactly the same code as the app.
 */

export type FundGroup = "equity" | "debt" | "hybrid" | "solution" | "other";

export interface FundCategory {
  id: string;
  label: string;
  group: FundGroup;
  /** Are funds in this category alike enough for "better or worse than its peers" to mean something? */
  peers: boolean;
}

const cat = (id: string, label: string, group: FundGroup, peers = true): FundCategory => ({ id, label, group, peers });

export const FUND_CATEGORIES: FundCategory[] = [
  cat("large", "Large Cap", "equity"),
  cat("mid", "Mid Cap", "equity"),
  cat("small", "Small Cap", "equity"),
  cat("flexi", "Flexi Cap", "equity"),
  cat("multi", "Multi Cap", "equity"),
  cat("largemid", "Large & Mid Cap", "equity"),
  cat("elss", "ELSS (tax saver)", "equity"),
  cat("focused", "Focused", "equity"),
  cat("value", "Value & Contra", "equity"),
  cat("dividend", "Dividend Yield", "equity"),
  cat("sector", "Sectoral & Thematic", "equity", false),
  cat("liquid", "Liquid", "debt"),
  cat("overnight", "Overnight", "debt"),
  cat("money", "Money Market", "debt"),
  cat("ultrashort", "Ultra Short", "debt"),
  cat("short", "Short Term", "debt"),
  cat("medium", "Medium & Long Term", "debt"),
  cat("corporate", "Corporate Bond", "debt"),
  cat("bankpsu", "Banking & PSU", "debt"),
  cat("credit", "Credit Risk", "debt"),
  cat("gilt", "Gilt", "debt"),
  cat("dynamic", "Dynamic Bond", "debt"),
  cat("floating", "Floating Rate", "debt"),
  cat("aggressive", "Aggressive Hybrid", "hybrid"),
  cat("conservative", "Conservative Hybrid", "hybrid"),
  cat("balanced", "Balanced Advantage", "hybrid"),
  cat("multiasset", "Multi Asset", "hybrid"),
  cat("eqsavings", "Equity Savings", "hybrid"),
  cat("arbitrage", "Arbitrage", "hybrid"),
  cat("retirement", "Retirement & Children's", "solution", false),
  cat("index", "Index Funds", "other", false),
  cat("etf", "ETFs", "other", false),
  cat("intl", "International", "other", false),
  cat("gold", "Gold", "other", false),
  cat("silver", "Silver", "other", false),
  cat("fof", "Fund of Funds", "other", false),
];

export const GROUP_LABEL: Record<FundGroup, string> = { equity: "Equity", debt: "Debt", hybrid: "Hybrid", solution: "Goal based", other: "Index, gold & more" };

const BY_ID = new Map(FUND_CATEGORIES.map((c) => [c.id, c]));
export const fundCategory = (id: string): FundCategory => BY_ID.get(id) ?? cat(id, id, "other", false);

/** AMFI's sub-category numbers on its fund performance page → our category. 38 and 39 need the name too. */
const SUB: Record<number, string> = {
  1: "large", 2: "largemid", 3: "flexi", 4: "multi", 5: "mid", 6: "small", 7: "value", 8: "elss", 9: "value", 10: "dividend", 11: "focused", 12: "sector", 44: "sector", 45: "sector",
  13: "medium", 14: "medium", 15: "short", 16: "medium", 17: "money", 18: "ultrashort", 19: "ultrashort", 20: "liquid", 21: "overnight", 22: "dynamic", 23: "corporate", 24: "credit", 25: "bankpsu",
  26: "floating", 28: "gilt", 29: "gilt", 46: "medium", 30: "aggressive", 31: "conservative", 32: "eqsavings", 33: "arbitrage", 34: "multiasset", 35: "balanced", 40: "aggressive", 36: "retirement", 37: "retirement",
};

const ABROAD = /nasdaq|s&p ?500|s ?& ?p 500|\bus\b|u\.s\.|\bfang\b|hang ?seng|global|world|international|overseas|greater china|\bchina\b|asean|europe|emerging markets|japan|taiwan|brazil|korea|\bmsci (?!india)/i;

export function categoryOf(sub: number, name: string, amfiCategory = ""): string {
  if (/overseas/i.test(amfiCategory)) return "intl";
  if (sub === 38 || sub === 39) {
    const gold = /\bgold\b/i.test(name);
    const silver = /\bsilver\b/i.test(name);
    if (gold && silver) return sub === 39 ? "fof" : "etf";
    if (gold) return "gold";
    if (silver) return "silver";
    if (ABROAD.test(name)) return "intl";
    if (sub === 39) return "fof";
    return /\betfs?\b|exchange traded|\bbees\b/i.test(name) || /ETF/.test(amfiCategory) ? "etf" : "index";
  }
  return SUB[sub] ?? "sector";
}

export interface PlanInfo {
  direct: boolean | null;
  /** growth, idcw (pays money out), or null when the name doesn't say. */
  option: "growth" | "idcw" | null;
}

export function planOf(name: string): PlanInfo {
  const n = name.toLowerCase();
  const direct = /\bdirect\b/.test(n) ? true : /\bregular\b|\bretail\b/.test(n) ? false : null;
  const idcw = /idcw|dividend|income distribution|payout|reinvest|bonus/.test(n.replace(/dividend yield|dividend opportunit\w*|dividend leaders|dividend aristocrats/g, ""));
  const option = idcw ? "idcw" : /growth|cumulative/.test(n.replace(/growth (sector|fund|opportun|and|&)/g, "")) ? "growth" : null;
  return { direct, option };
}

/** The scheme's name with plan / option words, brackets and punctuation taken out, for matching across sources. */
export function schemeKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/- *\((growth|idcw)\)/g, "- $1")
    .replace(/\([^)]*\)?/g, " ")
    .replace(/exchange traded funds?/g, "etf")
    .replace(/&/g, " and ")
    .replace(/\b(direct|regular|retail|institutional|standard)\b(\s+plan)?/g, " ")
    .replace(/\s-\s*(growth|cumulative|idcw|income distribution|dividend(?! yield)|payout|bonus).*$/g, " ")
    .replace(/\b(growth|cumulative) (option|plan)\b/g, " ")
    .replace(/\bjune\b/g, "jun")
    .replace(/\bapril\b/g, "apr")
    .replace(/mid ?cap/g, "midcap")
    .replace(/small ?cap/g, "smallcap")
    .replace(/large ?cap/g, "largecap")
    .replace(/multi ?cap/g, "multicap")
    .replace(/flexi ?cap/g, "flexicap")
    .replace(/\bfof\b/g, "fund of fund")
    .replace(/\b(the|an|a|open|ended|scheme|fund|funds|of|and|plan|option)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

/** "BANDHAN Small Cap Fund" → "Bandhan Small Cap Fund"; leaves short all-capital words (HDFC, ETF, PSU) alone. */
export function tidyName(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[A-Z]{5,}\b/g, (w) => (/^(ICICI|CRISIL|INVIT|TRUSTMF|SENSEX|NASDAQ|PPFAS)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase()));
}

/** Words two names share, 0 to 1. */
export function nameOverlap(a: string, b: string): number {
  const w = (s: string) => new Set(s.toLowerCase().replace(/\([^)]*\)?/g, " ").replace(/&/g, " and ").split(/[^a-z0-9]+/).filter((x) => x && !/^(fund|plan|direct|regular|growth|option|the|and|of)$/.test(x)));
  const x = w(a);
  const y = w(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const t of x) if (y.has(t)) n++;
  return n / Math.max(x.size, y.size);
}
