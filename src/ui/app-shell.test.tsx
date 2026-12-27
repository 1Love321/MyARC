import { House, Users } from "lucide-react";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import messages from "../../messages/en-US.json" with { type: "json" };
import { AppShell, type AppShellProps } from "./index";

const nav = [
  { href: "/", label: "Home", icon: House },
  { href: "/members", label: "Members", icon: Users, group: "Officers" },
];

const intl = { locale: "en-US", timeZone: "UTC", messages } as const;
const shell = { clubName: "Example Radio Club", nav, current: "/members", callsign: "N0CALL", children: "Members" };

function renderShell(props: Omit<AppShellProps, "children"> = shell) {
  return renderToStaticMarkup(
    <NextIntlClientProvider {...intl}>
      <AppShell {...props}>{shell.children}</AppShell>
    </NextIntlClientProvider>,
  );
}

describe("AppShell", () => {
  it("sets a callsign in the callsign face, and a name without a callsign in plain text", () => {
    expect(renderShell()).toContain('<span class="ma-callsign">N0CALL</span>');
    const { clubName, nav: items, current } = shell;
    const html = renderShell({ clubName, nav: items, current, accountName: "Sample Member" });
    expect(html).toContain("<span>Sample Member</span>");
    expect(html).not.toContain("ma-callsign");
  });

  it("puts the skip link first, then header, nav, main and footer", () => {
    const html = renderShell();
    const order = ['href="#main"', "<header", "<nav", "<main", "<footer"].map((tag) => html.indexOf(tag));
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Nothing focusable comes before the skip link.
    expect(html.search(/<(a|button|input|select|textarea)\b/)).toBe(html.indexOf('<a class="ma-skip"'));
    expect(html).toMatch(/<main[^>]*id="main"[^>]*tabindex="-1"|<main[^>]*tabindex="-1"[^>]*id="main"/);
    expect(html).toContain(messages.shell.skip);
  });

  it("marks only the current page with aria-current", () => {
    const html = renderShell();
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a(?=[^>]*href="\/members")[^>]*aria-current="page"/);
    expect(html).toContain("Officers");
  });
});
