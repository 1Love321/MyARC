import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseChangelog } from "@/lib/version";
import { ReleaseNotes, type ReleaseNotesLabels } from "./ReleaseNotes";

const labels: ReleaseNotesLabels = {
  unreleased: "Coming in the next release",
  released: (date) => `Released ${date}`,
  emptyTitle: "No release notes yet",
  emptyBody: "Notes show here once released.",
  errorTitle: "The release notes couldn’t be read",
  errorBody: "Tell your server's administrator.",
};

const changelog = `# Changelog

## [Unreleased]

### Added

- Run \`docker compose pull\` to upgrade.

## [0.2.0] - 2027-01-15

### Fixed

- Sign-in codes expire.
`;

const render = (releases: Parameters<typeof ReleaseNotes>[0]["releases"]) =>
  renderToStaticMarkup(<ReleaseNotes releases={releases} labels={labels} />);

describe("ReleaseNotes", () => {
  it("shows each release newest first with its date, sections and items, backticks as code", () => {
    const html = render(parseChangelog(changelog));
    expect(html.indexOf("Coming in the next release")).toBeLessThan(html.indexOf("0.2.0"));
    expect(html).toMatch(/<h2[^>]*>Coming in the next release<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>0.2.0<\/h2><p class="ma-muted">Released 2027-01-15<\/p>/);
    expect(html).toContain("<h3");
    expect(html).toContain(">Added</h3>");
    expect(html).toContain("<li>Run <code>docker compose pull</code> to upgrade.</li>");
    expect(html).toContain("<li>Sign-in codes expire.</li>");
    expect(html).not.toContain("role=\"alert\"");
  });

  it("says there are no release notes yet when the changelog has no releases", () => {
    const html = render(parseChangelog("# Changelog\n"));
    expect(html).toContain('role="status"');
    expect(html).toContain("No release notes yet");
  });

  it("shows an error when the changelog couldn't be read", () => {
    const html = render(null);
    expect(html).toContain('role="alert"');
    expect(html).toContain("The release notes couldn’t be read");
  });
});
