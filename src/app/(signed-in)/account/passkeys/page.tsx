import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { passkeysOf } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { PasskeyList } from "./PasskeyList";

const path = "/account/passkeys";

// Reads the signed-in person and their passkeys on each request.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("passkeys");
  return { title: t("pageTitle") };
}

// Add, name and remove passkeys (P0-07, docs/specs/passkeys.md).
export default async function PasskeysPage() {
  const { clubId } = await viewer({ allowWeak: true });
  const [passkeys, timeZone] = await Promise.all([passkeysOf(clubId, await headers()), getSetting(clubId, "club.timeZone")]);
  const rows = (passkeys ?? []).map(({ id, name, createdAt }) => ({ id, name, added: formatDate(new Date(createdAt), { timeZone }) }));
  return (
    <SignedInShell current={path} allowWeak>
      <PasskeyList passkeys={rows} />
    </SignedInShell>
  );
}
