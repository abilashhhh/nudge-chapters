// Domain types. These mirror the Postgres schema in supabase/migrations/0001_init.sql.
// Dates are ISO "YYYY-MM-DD" strings; money values are plain numbers in the
// row's own currency.

export type ISODate = string;
export type UUID = string;

interface Owned {
  id: UUID;
  user_id?: UUID;
  created_at?: string;
  updated_at?: string;
}

export type AccountType = "savings" | "current" | "cash" | "wallet" | "other";

export interface Account extends Owned {
  name: string;
  type: AccountType;
  institution?: string | null;
  /** Last digits of the account number, to match bank SMS ("A/c XX1234"). */
  last4?: string | null;
  /** Last digits of the account's debit card ("Debit Card XX5625" in SMS). */
  card_last4?: string | null;
  currency: string;
  opening_balance: number;
  opening_date: ISODate;
  min_balance: number;
  include_in_cash: boolean;
  is_emergency_fund: boolean;
  last_verified_at?: ISODate | null;
  archived: boolean;
  color?: string | null;
  notes?: string | null;
}

export interface Category extends Owned {
  name: string;
  kind: "income" | "expense";
  is_fixed: boolean;
  is_essential: boolean;
  color?: string | null;
  archived: boolean;
}

export interface CreditCard extends Owned {
  name: string;
  issuer?: string | null;
  last4?: string | null;
  network?: string | null;
  credit_limit: number;
  statement_day: number;
  due_day: number;
  /** Paid in full at the end of every month: the bill closes on the month's last day and is due that day. */
  pay_by_month_end?: boolean | null;
  payment_account_id?: UUID | null;
  opening_outstanding: number;
  opening_date: ISODate;
  expected_monthly_spend: number;
  annual_fee: number;
  interest_rate_apr: number;
  reward_points: number;
  color?: string | null;
  /** Tracked on its own (e.g. a card someone else repays): its bills aren't counted in To Pay, Free to spend or totals. */
  track_separately?: boolean | null;
  /** Cards from one bank that share one limit carry the same group name (e.g. "Axis"). */
  shared_limit_group?: string | null;
  archived: boolean;
  notes?: string | null;
}

export interface CardStatement extends Owned {
  card_id: UUID;
  statement_date: ISODate;
  due_date: ISODate;
  total_due: number;
  min_due: number;
  notes?: string | null;
}

export type LoanType = "home" | "personal" | "vehicle" | "education" | "gold" | "card_emi" | "consumer" | "other";

export interface Loan extends Owned {
  name: string;
  lender?: string | null;
  type: LoanType;
  principal: number;
  interest_rate: number;
  interest_type: "reducing" | "flat";
  tenure_months: number;
  emi_amount?: number | null;
  first_emi_date: ISODate;
  emis_paid_offset: number;
  payment_account_id?: UUID | null;
  card_id?: UUID | null;
  /** Bought for someone else who repays you (e.g. a friend's laptop on your card). Not a personal expense. */
  reimbursable_person?: string | null;
  processing_fee: number;
  status: "active" | "closed";
  notes?: string | null;
}

/** Where a chit installment's figures came from (the "source / confirmation" of the record). */
export type ChitRecordSource = "foreman_slip" | "foreman_message" | "passbook" | "own_estimate" | "other";

/**
 * One installment of a chit. Chit payments depend on each month's auction, so every installment
 * keeps its own figures instead of assuming the first month's amount repeats.
 * Cash actually paid is a `chit_installment` transaction; `paid_amount` is only for installments
 * paid before you started tracking (their cash is already in your balances).
 */
export interface ChitInstallmentRecord {
  /** 1-based installment number. */
  no: number;
  /** Override of the scheduled due date. */
  due_date?: ISODate | null;
  /** Override of the chit's base installment for this month. */
  base_amount?: number | null;
  auction_date?: ISODate | null;
  /** Discount the winning bidder accepted for the whole group (for reference). */
  auction_discount?: number | null;
  /** Your share of that discount (dividend / benefit), which reduces this installment. */
  dividend?: number | null;
  /** Other charges added to this installment. */
  fees?: number | null;
  /** Confirmed amount due, when the slip states it directly. Otherwise base − dividend + fees. */
  payable?: number | null;
  /** Amount paid, only for installments paid before tracking began. */
  paid_amount?: number | null;
  paid_date?: ISODate | null;
  source?: ChitRecordSource | null;
  note?: string | null;
}

export interface Chit extends Owned {
  name: string;
  provider?: string | null;
  chit_value: number;
  /** Base (full) installment before any auction dividend — usually chit value ÷ number of months. */
  monthly_contribution: number;
  installments: number;
  start_date: ISODate;
  installments_paid_offset: number;
  payout_status: "pending" | "received";
  payout_amount?: number | null;
  payout_date?: ISODate | null;
  commission_pct: number;
  auction_notes?: string | null;
  account_id?: UUID | null;
  /** Per-installment auction results and older payments. Missing on rows saved before this existed. */
  installment_records?: ChitInstallmentRecord[] | null;
  status: "active" | "completed" | "closed";
  notes?: string | null;
}

export type GoalKind = "emergency" | "house" | "vehicle" | "travel" | "education" | "retirement" | "wedding" | "gadget" | "other";

export interface Goal extends Owned {
  name: string;
  kind: GoalKind;
  target_amount: number;
  target_date?: ISODate | null;
  current_amount: number;
  monthly_contribution: number;
  linked_account_ids: UUID[];
  linked_investment_ids: UUID[];
  /** 1 Critical · 2 High · 3 Medium · 4 Low. */
  priority: 1 | 2 | 3 | 4;
  /** Starts receiving money only after this goal reaches `min_before_start` (its full target when 0). */
  depends_on?: UUID | null;
  min_before_start?: number | null;
  /** Paused goals keep their progress but get no new money. */
  paused?: boolean | null;
  expected_return?: number | null;
  color?: string | null;
  archived: boolean;
  notes?: string | null;
}

export type InvestmentType =
  | "mutual_fund" | "stock" | "etf" | "epf" | "ppf" | "nps" | "fd" | "rd" | "gold"
  | "bond" | "real_estate" | "vehicle" | "crypto" | "other";

export type AssetClass = "equity" | "debt" | "hybrid" | "gold" | "real_estate" | "cash" | "other";

export interface Investment extends Owned {
  type: InvestmentType;
  name: string;
  institution?: string | null;
  identifier?: string | null;
  asset_class: AssetClass;
  units?: number | null;
  avg_cost?: number | null;
  current_price?: number | null;
  invested_amount: number;
  current_value?: number | null;
  value_as_of?: ISODate | null;
  expected_return?: number | null;
  interest_rate?: number | null;
  start_date?: ISODate | null;
  maturity_date?: ISODate | null;
  sip_amount: number;
  sip_day?: number | null;
  sip_account_id?: UUID | null;
  sip_active: boolean;
  track_from: ISODate;
  employee_contribution: number;
  employer_contribution: number;
  pension_contribution: number;
  /** The part of an EPF balance held in the pension scheme (EPS). */
  pension_balance?: number | null;
  is_international: boolean;
  currency: string;
  goal_id?: UUID | null;
  /** Digital gold, silver and other metals only: the SIPs and the last price typed in (see lib/gold.ts). */
  gold?: GoldHolding | null;
  archived: boolean;
  notes?: string | null;
}

export type GoldEvery = "daily" | "weekly" | "monthly";

export interface GoldSip {
  id: UUID;
  /** The amount and frequency now; `terms` keeps earlier ones. */
  amount: number;
  every: GoldEvery;
  status: "active" | "paused" | "cancelled";
  /** When instalments run: a change or a pause ends one stretch and may start another. */
  terms: { from: ISODate; to: ISODate | null; amount: number; every: GoldEvery }[];
  /** Days the payment didn't go through. */
  missed?: ISODate[];
  /** Instalments bought before tracking began (already in the holding's units). */
  before?: { date: ISODate; count: number; paid: number; grams: number; bonus: number } | null;
  /** The streak as the gold app showed it on a day. */
  streak?: { date: ISODate; n: number } | null;
}

export interface GoldHolding {
  /** "gold" when left out; "silver", "platinum", or a name typed in (see METALS in lib/gold.ts). */
  metal?: string;
  sips: GoldSip[];
  /** The last price typed in from the app, and the metal's ETF price that day once known. */
  ref?: { date: ISODate; price: number; etf?: number } | null;
}

export interface InvestmentValuation extends Owned {
  investment_id: UUID;
  date: ISODate;
  value: number;
  price?: number | null;
  note?: string | null;
}

export interface Lending extends Owned {
  direction: "lent" | "borrowed";
  person: string;
  amount: number;
  date: ISODate;
  expected_date?: ISODate | null;
  interest_rate: number;
  account_id?: UUID | null;
  include_in_projection: boolean;
  written_off: boolean;
  /** Tracked on its own: not counted in "People owe me", Free to spend or totals. */
  track_separately?: boolean | null;
  notes?: string | null;
}

export interface Reserve extends Owned {
  name: string;
  target_amount: number;
  current_amount: number;
  monthly_funding: number;
  due_date?: ISODate | null;
  color?: string | null;
  notes?: string | null;
}

export type Frequency = "once" | "weekly" | "biweekly" | "monthly" | "quarterly" | "half_yearly" | "yearly" | "custom";
export type Certainty = "known" | "expected" | "uncertain";

export interface RecurringRule extends Owned {
  name: string;
  kind: "income" | "expense" | "transfer";
  amount: number;
  frequency: Frequency;
  interval_days?: number | null;
  day_of_month?: number | null;
  start_date: ISODate;
  end_date?: ISODate | null;
  track_from: ISODate;
  account_id?: UUID | null;
  to_account_id?: UUID | null;
  card_id?: UUID | null;
  category?: string | null;
  is_fixed: boolean;
  is_essential: boolean;
  is_subscription: boolean;
  certainty: Certainty;
  growth_pct?: number | null;
  tax_deducted: number;
  active: boolean;
  notes?: string | null;
}

export type OverrideSource = "rule" | "sip" | "loan" | "chit" | "card" | "lending";

export interface EventOverride extends Owned {
  source_type: OverrideSource;
  source_id: UUID;
  occurrence_date: ISODate;
  action: "skip" | "cancel" | "reschedule" | "adjust";
  new_date?: ISODate | null;
  new_amount?: number | null;
  note?: string | null;
}

export type TxType =
  | "income" | "expense" | "transfer" | "card_spend" | "card_payment"
  | "lend" | "lend_repayment" | "borrow" | "borrow_repayment"
  | "invest_buy" | "invest_sell" | "loan_emi" | "loan_prepayment"
  | "chit_installment" | "chit_payout" | "adjustment";

export interface Transaction extends Owned {
  date: ISODate;
  type: TxType;
  amount: number;
  account_id?: UUID | null;
  to_account_id?: UUID | null;
  card_id?: UUID | null;
  statement_id?: UUID | null;
  loan_id?: UUID | null;
  chit_id?: UUID | null;
  investment_id?: UUID | null;
  lending_id?: UUID | null;
  rule_id?: UUID | null;
  occurrence_date?: ISODate | null;
  is_partial: boolean;
  category?: string | null;
  description?: string | null;
  notes?: string | null;
  units?: number | null;
  price?: number | null;
  principal_part?: number | null;
  interest_part?: number | null;
  reconciled: boolean;
  import_hash?: string | null;
  tags: string[];
}

export interface NetWorthSnapshot extends Owned {
  date: ISODate;
  cash: number;
  investments: number;
  other_assets: number;
  liabilities: number;
  net_worth: number;
  breakdown: Record<string, number>;
}

export interface AuditEvent {
  id: number | string;
  table_name: string;
  record_id?: string | null;
  action: "insert" | "update" | "delete";
  old_data?: Record<string, unknown> | null;
  new_data?: Record<string, unknown> | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Profile, assumptions and preferences
// ---------------------------------------------------------------------------

export interface ReturnAssumptions {
  equity: number;
  debt: number;
  hybrid: number;
  gold: number;
  real_estate: number;
  cash: number;
  other: number;
  epf: number;
}

export interface ScenarioAssumptions {
  /** % per year applied to income rules without their own growth rate. */
  salaryGrowth: number;
  /** % per year applied to expense rules without their own growth rate. */
  expenseGrowth: number;
  /** Multiplier applied to all planned income (1 = as planned). */
  incomeFactor: number;
  /** Multiplier applied to variable (non-fixed) expenses. */
  variableExpenseFactor: number;
  /** Expected annual return by asset class, in %. */
  returns: ReturnAssumptions;
  /** Include events marked "uncertain" (e.g. a bonus, a friend's repayment). */
  includeUncertain: boolean;
}

export type ScenarioKey = "base" | "conservative" | "optimistic" | "custom";

export interface Assumptions {
  inflation: number;
  scenarios: Record<ScenarioKey, ScenarioAssumptions>;
}

export interface DashboardWidgetPref {
  id: string;
  hidden?: boolean;
}

export interface SinkingFund {
  id: string;
  name: string;
  /** What it costs each time. */
  amount: number;
  /** When it's next due. */
  due: ISODate;
  /** Months between one time and the next (12 = yearly); 0 = just once. */
  everyMonths: number;
  /** Put aside so far for the next time. */
  saved: number;
  /** Where it comes from, when made from your data (an insurance policy, a card's annual fee…). */
  source?: string | null;
}

export interface Preferences {
  theme?: "system" | "light" | "dark";
  /** Live prices for stocks and mutual funds, fetched when the app opens. `codes` = what each holding was matched to by name. */
  livePrices?: { off?: boolean; codes?: Record<string, { code: string; matched?: string }> };
  /** IPO dates: also SME issues, and whether to push them to this person's phones (read by the ipo-feed function). */
  ipoAlerts?: { sme?: boolean; push?: boolean };
  /** Bank SMS import: add confident matches without asking, and match balances to the SMS. */
  sms?: { autoAdd?: boolean; matchBalance?: boolean; selfNames?: string[] };
  /** Tax estimate: amounts you typed in (anything left out comes from your data). */
  tax?: Partial<Record<"salary" | "other" | "employerNps" | "c80" | "d80" | "d80Parents" | "nps" | "homeLoanInterest" | "hra" | "otherDeductions" | "professionalTax", number>>;
  /** Sinking funds: money put aside every month for a cost that comes once or a few times a year. */
  sinkingFunds?: SinkingFund[];
  maskValues?: boolean;
  dashboard?: { desktop?: DashboardWidgetPref[]; mobile?: DashboardWidgetPref[] };
  dismissedAlerts?: Record<string, ISODate>;
  notifications?: {
    browser?: boolean;
    lastNotified?: ISODate;
    modules?: Partial<Record<AlertModule, boolean>>;
    digest?: boolean;
    quietStart?: string;
    quietEnd?: string;
  };
  onboardingStep?: number;
  emergencyMonths?: number;
  projectionDate?: ISODate;
  showBmcWidget?: boolean;
  /** Sections and widgets the user hid. Hiding never changes the underlying data or calculations. */
  hidden?: { sections?: string[]; widgets?: string[] };
  visual?: { emoji?: boolean; celebrations?: boolean; spendIcons?: boolean; motion?: "full" | "subtle" | "off" };
  /** Minimum cash to keep untouched when planning goals. */
  cashBuffer?: number;
  /** Credit-utilisation alert, in % of limit (default 30). */
  utilAlert?: number;
  /** Warn when projected available cash would drop below this. */
  lowBalance?: number;
  /** Salary-day plans the user accepted or skipped, by month ("YYYY-MM"). */
  salaryPlans?: Record<string, { status: "accepted" | "skipped"; at: string }>;
  /**
   * Which version of the app to show. 1 = the original app with every screen; 2 = the simplified
   * five-section app (Home · My Money · To Pay · Savings · Menu). Presentation only — the data and
   * every calculation are the same in both. Missing = 2 (the default).
   */
  appVersion?: 1 | 2;
  /** Month tables: shown as one month at a time ("list") or a table, and how many months ahead. Kept until you change them. */
  gridView?: "table" | "list";
  gridAhead?: 3 | 6 | 12;
  /** How each list is shown, by list name, and under "<name>:table" whether its table is on. "tiles" and "table" are older values. */
  listViews?: Record<string, "list" | "tiles" | "cards" | "both" | "table" | "on" | "off">;
  /** Calendar: which kind of payments it shows. */
  calendarFilter?: string;
  /** Daily Rhythm: first day of the week in calendars (1 = Monday, 0 = Sunday). Missing = Monday. */
  rhythmWeekStart?: 0 | 1;
  /** Daily Rhythm: a day counts toward your overall streak when at least this % of its activities are done. Missing = 80. */
  rhythmDayGoal?: number;
}

export interface Profile {
  id: UUID;
  name?: string | null;
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  birth_year?: number | null;
  retirement_age: number;
  life_expectancy: number;
  mode: "simple" | "advanced";
  onboarding_done: boolean;
  assumptions: Partial<Assumptions>;
  preferences: Preferences;
  fx_rates: Record<string, number>;
  created_at?: string;
  updated_at?: string;
}

export type AlertModule = "bills" | "cards" | "loans" | "chits" | "sip" | "income" | "lending" | "goals" | "balance" | "spending" | "ipo";

// ---------------------------------------------------------------------------
// Personal system: tasks, checklists, notes, reminders, wishlist
// ---------------------------------------------------------------------------

export type LifeKind = "task" | "checklist" | "note" | "reminder" | "wishlist";
export type Repeat = "none" | "daily" | "weekly" | "monthly" | "yearly";

export interface ChecklistEntry {
  id: string;
  text: string;
  done: boolean;
}

/** Kind-specific fields. Prices and URLs belong to wishlist items; `items` to checklists and task subtasks. */
export interface LifeItemData {
  items?: ChecklistEntry[];
  url?: string | null;
  image_url?: string | null;
  target_price?: number | null;
  current_price?: number | null;
  /** Prices you've recorded over time, for the buy/wait check (facts you entered, not fetched). */
  price_history?: { date: ISODate; price: number }[];
  category?: string | null;
  /** Tasks: expected cost, reserved in the month the task is due. */
  estimated_cost?: number | null;
  /** "YYYY-MM-DD HH:MM" of the alarm you last turned off, so it doesn't ring again. */
  alarm_ack?: string | null;
  /** Photos you attached: "sb:<path>" in your private storage, or a data URL when using the app without an account. */
  images?: string[];
}

export interface LifeItem extends Owned {
  kind: LifeKind;
  title: string;
  body?: string | null;
  status: "open" | "done" | "archived";
  due_date?: ISODate | null;
  /** "HH:MM", local time — reminders only. */
  due_time?: string | null;
  repeat: Repeat;
  priority: 1 | 2 | 3;
  tags: string[];
  pinned: boolean;
  /** The chapter (goal) this belongs to. */
  goal_id?: UUID | null;
  data: LifeItemData;
  /** Where it came from: "user" for now; integrations will set their own. */
  source: string;
  completed_at?: string | null;
}

// ---------------------------------------------------------------------------
// Daily Rhythm: everyday activities (habits) and what happened on each day
// ---------------------------------------------------------------------------

/** daily: every day · days: on chosen weekdays · interval: every N days from the start date. */
export type HabitFrequency = "daily" | "days" | "interval";

export interface HabitSchedulePeriod {
  /** First day covered (inclusive); missing = from the start. */
  from?: ISODate | null;
  /** Day after the last day covered (exclusive). */
  until: ISODate;
  frequency: HabitFrequency | "off";
  days?: number[];
  interval_days?: number | null;
  /** The day "every N days" counts from. */
  anchor?: ISODate | null;
}

export interface Habit extends Owned {
  name: string;
  description?: string | null;
  category: string;
  /** An emoji shown beside the name. */
  icon?: string | null;
  color?: string | null;
  frequency: HabitFrequency;
  /** Weekdays for "days" (0 = Sunday … 6 = Saturday). */
  days: number[];
  interval_days?: number | null;
  /**
   * Schedules that applied before the current one (and "off" gaps while archived), so editing an activity's
   * days never rewrites its past. A day uses the first entry that covers it, else the current schedule.
   */
  schedule_history: HabitSchedulePeriod[];
  /** Optional measurable target (kept for later; checking off doesn't need it). */
  target_value?: number | null;
  target_unit?: string | null;
  start_date: ISODate;
  end_date?: ISODate | null;
  /** When in the day you do it, "HH:MM" local time. The checklist is ordered by it. */
  time?: string | null;
  /** Optional end of the slot ("HH:MM"), e.g. gym 10:00–11:00. */
  end_time?: string | null;
  /** "HH:MM" local time to be reminded (normally the same as `time`). */
  reminder_time?: string | null;
  sort_order: number;
  archived: boolean;
  /** No new days are scheduled from this date on; history before it stays. */
  archived_on?: ISODate | null;
}

/** What you recorded for one activity on one day. No record = pending today, missed in the past. */
export type HabitLogStatus = "pending" | "completed" | "missed" | "skipped";

export interface HabitLog extends Owned {
  habit_id: UUID;
  date: ISODate;
  status: HabitLogStatus;
  actual_value?: number | null;
  notes?: string | null;
  completed_at?: string | null;
}

// ---------------------------------------------------------------------------
// Insurance policies
// ---------------------------------------------------------------------------

/** Preset kinds; any other text is allowed too (your own kind). */
export type InsuranceType = "life" | "term" | "health" | "vehicle" | "home" | "travel" | "accident" | "critical_illness" | "other" | (string & {});
export type PremiumFrequency = "monthly" | "quarterly" | "half_yearly" | "yearly" | "once";

export interface InsurancePolicy extends Owned {
  name: string;
  type: InsuranceType;
  insurer?: string | null;
  policy_number?: string | null;
  /** Who's covered, in your words ("Me, Anu, parents"). */
  insured?: string | null;
  nominee?: string | null;
  /** Cover / sum assured / IDV. */
  sum_assured?: number | null;
  premium: number;
  frequency: PremiumFrequency;
  /** The next premium date you entered; later ones follow from the frequency. */
  premium_due_date?: ISODate | null;
  start_date?: ISODate | null;
  /** Policy end / maturity / renewal date. */
  end_date?: ISODate | null;
  account_id?: UUID | null;
  card_id?: UUID | null;
  notify: boolean;
  /** "HH:MM" local time the reminder rings. */
  notify_time: string;
  notify_days_before: number;
  /** The repeating bill that carries the premium. */
  rule_id?: UUID | null;
  /** The reminder that rings before / on the premium date. */
  reminder_id?: UUID | null;
  status: "active" | "lapsed" | "closed";
  notes?: string | null;
}

// ---------------------------------------------------------------------------
// Trading Training: what you did, never the lesson content (that ships with the app)
// ---------------------------------------------------------------------------

/** How you practised. */
export type TrainingMode = "learn" | "quiz" | "pattern" | "predict" | "analysis" | "revision" | "challenge" | "daily";

/** One sitting: a quiz, a practice round, a lesson's knowledge check or the daily challenge. */
export interface TrainingSession extends Owned {
  mode: TrainingMode;
  /** The lesson whose check this was, when it was one. */
  lesson_id?: string | null;
  /** Your date when it started (your time zone). */
  day: ISODate;
  started_at: string;
  finished_at?: string | null;
  /** XP for finishing it (daily challenge, revision round); answers carry their own. */
  bonus_xp: number;
}

/** One answer. The first answer to a question in a sitting is the only one kept. */
export interface TrainingAttempt extends Owned {
  session_id: UUID;
  question_id: string;
  mode: TrainingMode;
  topic: string;
  /** 1 beginner · 2 intermediate · 3 advanced */
  difficulty: 1 | 2 | 3;
  answer: unknown;
  correct: boolean;
  /** 0–1: partial credit (multi-select, matching) or direction + reasoning for predictions. */
  score: number;
  /** Predictions only: how good the reasons you gave were, 0–1 (kept apart from the direction). */
  reasoning_score?: number | null;
  /** The how-manyth time you've answered this question (1 = first try). */
  attempt_no: number;
  time_ms: number;
  xp: number;
  day: ISODate;
}

/** A lesson you opened or finished. */
export interface TrainingLesson extends Owned {
  lesson_id: string;
  status: "started" | "completed";
  completed_on?: ISODate | null;
  last_opened_at: string;
  /** Seconds spent reading it. */
  time_spent_s: number;
}

// ---------------------------------------------------------------------------
// The full in-memory dataset for a user
// ---------------------------------------------------------------------------

export interface ContactPhone {
  label: string;
  number: string;
}

/** Someone in your address book (imported from a .vcf file). */
export interface Contact extends Owned {
  name: string;
  phones: ContactPhone[];
  emails: string[];
  org?: string | null;
  title?: string | null;
  /** Year 1604 means the year isn't known. */
  birthday?: ISODate | null;
  address?: string | null;
  notes?: string | null;
  favorite: boolean;
}

export interface Dataset {
  profile: Profile;
  accounts: Account[];
  categories: Category[];
  credit_cards: CreditCard[];
  card_statements: CardStatement[];
  loans: Loan[];
  chits: Chit[];
  goals: Goal[];
  investments: Investment[];
  investment_valuations: InvestmentValuation[];
  lendings: Lending[];
  reserves: Reserve[];
  recurring_rules: RecurringRule[];
  event_overrides: EventOverride[];
  transactions: Transaction[];
  net_worth_snapshots: NetWorthSnapshot[];
  life_items: LifeItem[];
  habits: Habit[];
  habit_logs: HabitLog[];
  insurance_policies: InsurancePolicy[];
  contacts: Contact[];
  training_sessions: TrainingSession[];
  training_attempts: TrainingAttempt[];
  training_lessons: TrainingLesson[];
  trades: Trade[];
  ipo_applications: IpoApplication[];
}

export type TableName = Exclude<keyof Dataset, "profile">;

export const TABLES: TableName[] = [
  "accounts",
  "categories",
  "credit_cards",
  "card_statements",
  "loans",
  "chits",
  "goals",
  "investments",
  "investment_valuations",
  "lendings",
  "reserves",
  "recurring_rules",
  "event_overrides",
  "transactions",
  "net_worth_snapshots",
  "life_items",
  "habits",
  "habit_logs",
  "insurance_policies",
  "contacts",
  "training_sessions",
  "training_attempts",
  "training_lessons",
  "trades",
  "ipo_applications",
];

export type TradeSegment = "intraday" | "swing" | "delivery" | "fno" | "other";

/** One round trip in the trade journal. No exit yet = still open. */
export interface Trade extends Owned {
  symbol: string;
  name?: string | null;
  exchange?: string | null;
  segment: TradeSegment;
  side: "long" | "short";
  quantity: number;
  entry_date: ISODate;
  entry_price: number;
  exit_date?: ISODate | null;
  exit_price?: number | null;
  /** Brokerage, STT, exchange and other charges for the whole round trip. */
  charges: number;
  broker?: string | null;
  strategy?: string | null;
  notes?: string | null;
  tags: string[];
}

export type IpoStatus = "applied" | "allotted" | "not_allotted" | "listed" | "sold" | "withdrawn";

export interface IpoApplication extends Owned {
  name: string;
  symbol?: string | null;
  category: "retail" | "shni" | "bhni" | "employee" | "shareholder" | "other";
  apply_date: ISODate;
  /** Issue price per share (the upper band you bid at). */
  price: number;
  lot_size: number;
  lots: number;
  status: IpoStatus;
  allotted_shares: number;
  listing_date?: ISODate | null;
  listing_price?: number | null;
  sold_date?: ISODate | null;
  sold_price?: number | null;
  account_id?: UUID | null;
  broker?: string | null;
  notes?: string | null;
}

export type RowOf<T extends TableName> = Dataset[T][number];
