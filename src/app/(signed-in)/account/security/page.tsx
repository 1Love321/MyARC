import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { signInFactors } from "@/lib/auth";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { SecurityPanel } from "./SecurityPanel";

const path = "/account/security";

// Reads the session's strength and the person's factors on each request.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("security");
  return { title: t("title") };
}

// Use or set up a passkey or authenticator app (P0-07, docs/specs/strong-sign-in.md).
export default async function SecurityPage() {
  const { clubId, person } = await viewer({ allowWeak: true });
  const factors = await signInFactors(clubId, person.id);
  return (
    <SignedInShell current={path} allowWeak>
      <SecurityPanel state={{ blocked: person.needsStrong && !person.strong, needed: person.needsStrong, strong: person.strong, ...factors }} />
    </SignedInShell>
  );
}
