import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ShellDrawer } from "./ShellDrawer";

export interface NavItem {
  href: string;
  label: string;
  icon?: LucideIcon;
  /** Items with the same group follow each other under its heading: "Officers". */
  group?: string;
}

export interface AppShellProps {
  clubName: string;
  /** The club's logo; without one the shell shows the MyARC mark. */
  logo?: ReactNode;
  /** Only the items the member's role and the club's modules allow. */
  nav: NavItem[];
  /** The href of the page being shown. */
  current: string;
  /** The member's callsign, set in the callsign face; without one, their name in sentence case. */
  callsign?: string;
  /** Shown when the member has no callsign. */
  accountName?: string;
  /** Extra footer content, such as the club's contact link. */
  footer?: ReactNode;
  children: ReactNode;
}

const currentPage = "page";
const drawerIds = "drawer-nav";
const sidebarIds = "sidebar-nav";

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <path className="ma-mark-arc" d="M6 44A26 26 0 0 1 58 44" />
      <path className="ma-mark-arc" d="M18 44A14 14 0 0 1 46 44" />
      <circle className="ma-mark-dot" cx="32" cy="44" r="6" />
    </svg>
  );
}

/** Consecutive items with the same group form one list, labelled by the group's heading. */
function groupItems(nav: NavItem[]) {
  const groups: { name: string | undefined; items: NavItem[] }[] = [];
  for (const item of nav) {
    const last = groups.at(-1);
    if (last && last.name === item.group) last.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }
  return groups;
}

function NavLinks({ nav, current, label, idPrefix }: { nav: NavItem[]; current: string; label: string; idPrefix: string }) {
  return (
    <nav className="ma-nav" aria-label={label}>
      {groupItems(nav).map(({ name, items }, index) => {
        const headingId = `${idPrefix}-group-${index}`;
        return (
          <div key={headingId} className="ma-nav-section">
            {name && (
              <div id={headingId} className="ma-nav-group">
                {name}
              </div>
            )}
            <ul className="ma-nav-list" aria-labelledby={name ? headingId : undefined}>
              {items.map(({ href, label: text, icon: Icon }) => (
                <li key={href}>
                  <Link href={href} aria-current={href === current ? currentPage : undefined}>
                    {Icon && <Icon className="ma-icon" aria-hidden />}
                    {text}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** The frame around every signed-in page: docs/design/system/brand/3-layout.md. */
export function AppShell({ clubName, logo, nav, current, callsign, accountName, footer, children }: AppShellProps) {
  const t = useTranslations("shell");
  const links = (prefix: string) => <NavLinks nav={nav} current={current} label={t("navLabel")} idPrefix={prefix} />;
  return (
    <div className="ma-shell">
      <a className="ma-skip" href="#main">
        {t("skip")}
      </a>
      <header className="ma-topbar">
        <ShellDrawer openLabel={t("openMenu")} closeLabel={t("closeMenu")} dialogLabel={t("menu")}>
          {links(drawerIds)}
        </ShellDrawer>
        <Link className="ma-club" href="/">
          {logo ?? <Mark size={36} />}
          {clubName}
        </Link>
        <span className="ma-spacer" />
        {callsign ? <span className="ma-callsign">{callsign}</span> : <span>{accountName}</span>}
      </header>
      <div className="ma-sidebar">{links(sidebarIds)}</div>
      <main id="main" tabIndex={-1} className="ma-main">
        {children}
      </main>
      <footer className="ma-footer">
        {footer}
        <span className="ma-spacer" />
        <span className="ma-powered">
          <Mark size={20} />
          {t("poweredBy")}
        </span>
      </footer>
    </div>
  );
}
