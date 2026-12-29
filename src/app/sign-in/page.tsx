import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { clubBranding, PublicPage } from "../PublicPage";
import { SignInForm } from "./SignInForm";

// Reads the club's name and logo on each request.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  const branding = await clubBranding();
  return { title: t("pageTitle", { clubName: branding?.name || t("logoAlt") }) };
}

// Sign in with an emailed code (P0-07, docs/specs/sign-in-code.md).
export default async function SignInPage() {
  return (
    <PublicPage branding={await clubBranding()}>
      <SignInForm />
    </PublicPage>
  );
}
