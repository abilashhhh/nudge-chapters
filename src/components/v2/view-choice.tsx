"use client";

/** List / Cards / Both (and Table) for one list. Each list remembers its own choice on this device. */
import { useSyncExternalStore } from "react";
import { Segmented } from "../ui/misc";

export type View = "list" | "table" | "cards" | "both";
const LABEL: Record<View, string> = { list: "List", table: "Table", cards: "Cards", both: "Both" };

const listeners = new Set<() => void>();
const chosen = new Map<string, string | null>();
const storageKey = (key: string) => `nudge:${key}-view`;

function read(key: string): string | null {
  if (!chosen.has(key)) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(storageKey(key));
    } catch {
      // Storage blocked: the choice lasts until the page is closed.
    }
    chosen.set(key, saved);
  }
  return chosen.get(key) ?? null;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export const LIST_CARDS_BOTH: View[] = ["list", "cards", "both"];
export const WITH_TABLE: View[] = ["list", "table", "cards", "both"];

/** The saved view for a list, or `fallback` when none was picked (or the saved one isn't offered here). */
export function useView(key: string, options: View[] = LIST_CARDS_BOTH, fallback: View = "list") {
  const saved = useSyncExternalStore(subscribe, () => read(key), () => null);
  const view = options.find((o) => o === saved) ?? fallback;
  const set = (v: View) => {
    chosen.set(key, v);
    try {
      localStorage.setItem(storageKey(key), v);
    } catch {
      // As above.
    }
    listeners.forEach((l) => l());
  };
  return { view, set, options, cards: view === "cards" || view === "both", list: view === "list" || view === "both", table: view === "table" };
}

export function ViewSwitch({ choice }: { choice: ReturnType<typeof useView> }) {
  return (
    <div role="group" aria-label="Show as" className="shrink-0">
      <Segmented size="sm" value={choice.view} onChange={choice.set} options={choice.options.map((id) => ({ id, label: LABEL[id] }))} />
    </div>
  );
}
