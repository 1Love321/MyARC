import { getTranslations } from "next-intl/server";
import type { LicenseClass, TermStatus } from "@/lib/membership";

/**
 * Names for license classes and term statuses, and the edit page's message for each refusal of
 * updateMemberRecord (by field and code). The keys are literal so the message test can check them.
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
  const errors: Record<string, string> = {
    "callSign.invalid": t("errors.callSign.invalid"),
    "callSign.taken": t("errors.callSign.taken"),
    "licenseClass.unknown": t("errors.licenseClass.unknown"),
    "licenseExpiresOn.invalid": t("errors.licenseExpiresOn.invalid"),
    "arrlExpiresOn.invalid": t("errors.arrlExpiresOn.invalid"),
    "arrlExpiresOn.notMember": t("errors.arrlExpiresOn.notMember"),
    "phone.tooLong": t("errors.phone.tooLong"),
    "address.tooLong": t("errors.address.tooLong"),
  };
  return { classes, statuses, errors };
}
