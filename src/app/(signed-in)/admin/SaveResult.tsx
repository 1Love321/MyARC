"use client";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * The result of a save, after the page reloads: focused so screen readers read it, and dropped from the address so a reload
 * doesn't repeat it. With keepAddress, the address stays (a form's answers live in it).
 */
export function SaveResult({ children, keepAddress }: { children: ReactNode; keepAddress?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    if (!keepAddress) window.history.replaceState(null, "", window.location.pathname);
  }, [keepAddress]);
  return (
    <div ref={ref} tabIndex={-1}>
      {children}
    </div>
  );
}
