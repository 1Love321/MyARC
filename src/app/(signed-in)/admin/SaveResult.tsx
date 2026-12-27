"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** The result of a save, after the page reloads: focused so screen readers read it, and dropped from the address so a reload doesn't repeat it. */
export function SaveResult({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return (
    <div ref={ref} tabIndex={-1}>
      {children}
    </div>
  );
}
