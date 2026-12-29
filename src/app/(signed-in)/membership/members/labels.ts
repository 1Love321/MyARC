import { getTranslations } from "next-intl/server";
import type { LicenseClass, TermStatus } from "@/lib/membership";

/**
 * Names for license classes and term statuses. The keys are literal so the message test can check them.
 */
export async function memberLabels() {
  const t = await getTranslations("members");
  const classes: Record<LicenseClass, string> = {
    T: t("classes.T"),
    G: t("classes.G"),
    E: t("classes.E"),
    A: t("classes.A"),
    N: t("classes.N"),
    P: t("classes.P"),
  };
  const statuses: Record<TermStatus, string> = {
    pending: t("statuses.pending"),
    active: t("statuses.active"),
    grace: t("statuses.grace"),
    lapsed: t("statuses.lapsed"),
    cancelled: t("statuses.cancelled"),
  };
  return { classes, statuses };
}
