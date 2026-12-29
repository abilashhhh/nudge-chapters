"use client";

/**
 * The one way to choose how a list is shown: List / Cards / Both, and a separate Table button that shows or hides
 * the table underneath. Saved per list with your settings, so it stays as you left it on every device.
 */
import { Table2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { useStore } from "@/lib/store";
import { Segmented } from "../ui/misc";

export type View = "list" | "cards" | "both";
const LABEL: Record<View, string> = { list: "List", cards: "Cards", both: "Both" };

export const LIST_CARDS: View[] = ["list", "cards"];
export const LIST_CARDS_BOTH: View[] = ["list", "cards", "both"];

export interface ViewChoice {
  view: View;
  set: (v: View) => void;
  options: View[];
  /** Show the list / the cards / the table now? */
  list: boolean;
  cards: boolean;
  table: boolean;
  setTable: (on: boolean) => void;
}

/**
 * The saved choice for one list. `fallback` is used until one is picked, or when the saved one isn't in `options`.
 * `table` is whether the table starts on (off when left out).
 */
export function useView(key: string, { options = LIST_CARDS_BOTH, fallback = "list", table: tableOn = false }: { options?: View[]; fallback?: View; table?: boolean } = {}): ViewChoice {
  const all = useStore((s) => s.ds?.profile.preferences?.listViews);
  const saved = all?.[key];
  const savedTable = all?.[`${key}:table`];
  const save = (k: string, v: View | "on" | "off") => {
    const prefs = useStore.getState().ds?.profile.preferences;
    void useStore.getState().updatePrefs({ listViews: { ...(prefs?.listViews ?? {}), [k]: v } }).catch(() => undefined);
  };
  // "tiles" and "table" were saved by the older switches.
  const view = options.find((o) => o === (saved === "tiles" ? "cards" : saved)) ?? fallback;
  return {
    view,
    set: (v) => {
      // Picking a view replaces an old "table", so remember that the table was on.
      if (saved === "table" && !savedTable) save(`${key}:table`, "on");
      save(key, v);
    },
    options,
    list: view !== "cards",
    cards: view !== "list",
    table: savedTable ? savedTable === "on" : saved === "table" || tableOn,
    setTable: (on) => save(`${key}:table`, on ? "on" : "off"),
  };
}

/** `noTable` leaves out the Table button, for lists that have no table. */
export function ViewSwitch({ choice, noTable, className }: { choice: ViewChoice; noTable?: boolean; className?: string }) {
  return (
    <div role="group" aria-label="Show as" className={cn("flex shrink-0 items-center gap-1.5", className)}>
      <Segmented size="sm" value={choice.view} onChange={choice.set} options={choice.options.map((id) => ({ id, label: LABEL[id] }))} />
      {!noTable && (
        <button
          type="button"
          aria-pressed={choice.table}
          title={choice.table ? "Hide the table" : "Show the table"}
          onClick={() => choice.setTable(!choice.table)}
          className={cn(
            "inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[12.5px] font-medium transition-colors",
            choice.table ? "border-inverse bg-inverse text-on-inverse" : "border-line bg-surface text-ink-2 hover:text-ink",
          )}
        >
          <Table2 className="h-3.5 w-3.5" aria-hidden />
          Table
        </button>
      )}
    </div>
  );
}
