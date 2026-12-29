import { getTranslations } from "next-intl/server";
import type { ApplicationStatus } from "@/lib/membership";
import type { StatusTone } from "@/ui";

/** How each application status shows: the badge carries an icon and a word as well as the tone. */
export const STATUS_TONES: Record<ApplicationStatus, StatusTone> = {
  draft: "info",
  submitted: "info",
  waiting_for_payment: "warning",
  waiting_for_approval: "info",
  needs_information: "warning",
  approved: "success",
  rejected: "danger",
};

/** Names for application statuses. The keys are literal so the message test can check them. */
export async function approvalLabels() {
  const t = await getTranslations("approvals");
  const statuses: Record<ApplicationStatus, string> = {
    draft: t("statuses.submitted"),
    submitted: t("statuses.submitted"),
    waiting_for_payment: t("statuses.waiting_for_payment"),
    waiting_for_approval: t("statuses.waiting_for_approval"),
    needs_information: t("statuses.needs_information"),
    approved: t("statuses.approved"),
    rejected: t("statuses.rejected"),
  };
  return { statuses };
}
