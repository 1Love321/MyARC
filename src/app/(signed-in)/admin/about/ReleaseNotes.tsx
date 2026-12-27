import type { ReactNode } from "react";
import type { Release } from "@/lib/version";
import { Alert } from "@/ui";
import styles from "./about.module.css";

export interface ReleaseNotesLabels {
  unreleased: string;
  /** Shown under a release with a date, given the date as YYYY-MM-DD, such as "Released Jan 15, 2027". */
  released: (date: string) => string;
  emptyTitle: string;
  emptyBody: string;
  errorTitle: string;
  errorBody: string;
}

/** Text with `backticked` parts shown as code; other Markdown stays plain text. */
export function withCode(text: string): ReactNode[] {
  return text.split(/(`[^`]+`)/).map((part, index) =>
    part.length > 2 && part.startsWith("`") && part.endsWith("`") ? <code key={index}>{part.slice(1, -1)}</code> : part,
  );
}

// The release notes from CHANGELOG.md, newest first (P0-15, docs/specs/about-and-upgrade.md); null releases means they couldn't be read.
export function ReleaseNotes({ releases, labels }: { releases: Release[] | null; labels: ReleaseNotesLabels }) {
  if (releases === null) {
    return (
      <Alert tone="danger" title={labels.errorTitle}>
        {labels.errorBody}
      </Alert>
    );
  }
  if (releases.length === 0) {
    return (
      <Alert tone="info" title={labels.emptyTitle}>
        {labels.emptyBody}
      </Alert>
    );
  }
  return (
    <div className={styles.releases}>
      {releases.map((release) => {
        const id = `release-${release.version.replace(/[^\w-]/g, "-")}`;
        return (
          <section key={release.version} className={styles.release} aria-labelledby={id}>
            <h2 id={id} className="ma-title-2">
              {release.version === "Unreleased" ? labels.unreleased : release.version}
            </h2>
            {release.date && <p className="ma-muted">{labels.released(release.date)}</p>}
            {release.sections.map((section) => (
              <div key={section.heading} className={styles.notes}>
                <h3 className={styles.heading}>{section.heading}</h3>
                <ul>
                  {section.items.map((item, index) => (
                    <li key={index}>{withCode(item)}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
