import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import type { Crumb } from "@/lib/v2/routes";

/** The small trail above a page's large title: Home › Markets › IPOs. Each parent is a link; the last one is where you are. */
export function Breadcrumbs({ trail, className }: { trail: Crumb[]; className?: string }) {
  if (trail.length < 2) return null;
  return (
    <nav aria-label="Breadcrumb" className={cn("no-print min-w-0 text-[12px] leading-tight text-ink-3", className)}>
      <ol className="flex min-w-0 items-center gap-1">
        {trail.map((c, i) => {
          const last = i === trail.length - 1;
          return (
            <li key={`${i}-${c.href}`} className={cn("flex items-center gap-1", last ? "min-w-0" : "shrink-0")}>
              {last ? (
                <span aria-current="page" className="truncate text-ink-2">
                  {c.label}
                </span>
              ) : (
                <>
                  <Link href={c.href} className="py-1 hover:text-ink hover:underline hover:underline-offset-2">
                    {c.label}
                  </Link>
                  <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
