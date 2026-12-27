"use client";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * The result of a save, after the page reloads: focused so screen readers read it, and dropped from the address so a reload
 * doesn't repeat it. With keepAddress, the address stays (a form's answers live in it); with keep, only the named fields stay
 * (a filter such as ?state=failed).
 */
export function SaveResult({ children, keepAddress, keep }: { children: ReactNode; keepAddress?: boolean; keep?: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const kept = keep?.join(",");
  useEffect(() => {
    ref.current?.focus();
    if (keepAddress) return;
    const current = new URLSearchParams(window.location.search);
    const stays = new URLSearchParams();
    for (const name of kept ? kept.split(",") : []) {
      const value = current.get(name);
      if (value !== null) stays.set(name, value);
    }
    const search = stays.toString();
    window.history.replaceState(null, "", window.location.pathname + (search ? `?${search}` : ""));
  }, [keepAddress, kept]);
  return (
    <div ref={ref} tabIndex={-1}>
      {children}
    </div>
  );
}
