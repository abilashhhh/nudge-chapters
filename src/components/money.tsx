"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useFinance } from "@/lib/finance";
import { currencySymbol, formatCompact, formatMoney } from "@/lib/money";

/**
 * Formats an amount in the user's currency. Projected values get the violet
 * dotted "estimate" treatment; values can be masked globally for privacy.
 */
export function Money({
  value,
  projected,
  compact,
  sign,
  decimals,
  className,
  tone,
  currency,
}: {
  value: number;
  projected?: boolean;
  compact?: boolean;
  sign?: boolean;
  decimals?: boolean;
  className?: string;
  /** auto: red when negative. pl (profit/loss): green above zero, red below. */
  tone?: "auto" | "pl" | "in" | "out";
  currency?: string;
}) {
  const { ctx } = useFinance();
  const masked = useHidden();
  const c = currency ? { ...ctx, currency } : ctx;
  const text = compact ? formatCompact(value, c) : formatMoney(value, c, { sign, decimals });
  const toneCls =
    tone === "in" ? "text-ok" : tone === "out" ? "text-ink" : tone === "auto" ? (value < 0 ? "text-danger" : "text-ink")
    : tone === "pl" ? (value > 0 ? "text-ok" : value < 0 ? "text-danger" : "text-ink")
    : "";
  return (
    <span
      className={cn("num", projected && "projected", masked && "masked", !projected && toneCls, className)}
      title={projected ? "Estimate — based on your plans and assumptions" : undefined}
      aria-label={masked ? "Hidden amount" : undefined}
    >
      {text}
    </span>
  );
}

/** True while "Hide amounts" is on. For amounts read aloud, or drawn by something other than <Money>. */
export function useHidden(): boolean {
  return !!useFinance().ds.profile.preferences?.maskValues;
}

/** Text with amounts written into it ("SIP ₹2,000"): only the amounts blur while "Hide amounts" is on. */
export function MaskedText({ children }: { children: string }) {
  const hidden = useHidden();
  const { ctx } = useFinance();
  if (!hidden) return <>{children}</>;
  const symbols = [...new Set([currencySymbol(ctx), "₹", "$", "€", "£"])].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return (
    <>
      {children.split(new RegExp(`((?:${symbols})\\s?\\d[\\d,.]*(?:Cr|[LKMB])?)`)).map((part, i) =>
        i % 2 ? (
          <span key={i} className="masked" aria-label="Hidden amount">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** Wraps plain text in MaskedText, and leaves anything else as it is. For places that take either. */
export const blurText = (v: ReactNode) => (typeof v === "string" ? <MaskedText>{v}</MaskedText> : v);

/** An amount axis on a chart while "Hide amounts" is on: dots, as a blur isn't reliable inside a chart. */
export const hiddenTick = () => "•••";

export function useMoneyFormat() {
  const { ctx } = useFinance();
  return {
    money: (n: number, opts?: { sign?: boolean; decimals?: boolean }) => formatMoney(n, ctx, opts),
    compact: (n: number) => formatCompact(n, ctx),
    ctx,
  };
}
