"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

const EVERY_MS = 5000;
const TIMES = 36;

/**
 * Reads the page again every few seconds for a few minutes, so a payment the processor confirms shows without a reload.
 * After that it marks the address checkout=slow, so the page says confirmation is taking longer.
 */
export function Refresh() {
  const router = useRouter();
  useEffect(() => {
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      if (count < TIMES) return router.refresh();
      clearInterval(timer);
      const query = new URLSearchParams(window.location.search);
      query.set("checkout", "slow");
      router.replace(`${window.location.pathname}?${query}`);
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
