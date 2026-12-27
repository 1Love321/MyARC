import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getReleaseNotes, getVersion, parseChangelog } from "./version.ts";

const SAMPLE = `# Changelog

All notable changes are listed here.

## [Unreleased]

### Added

- Automatic migrations at start.

## [0.2.0] - 2027-03-01

### Added

- Member list
  with search.
- Dues reminders.
  - By email.

### Fixed

- The sign-in page on phones.

## [0.1.0] - 2027-01-15

### Changed

- First release.

[Unreleased]: https://github.com/hawkaz/MyARC/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/hawkaz/MyARC/compare/v0.1.0...v0.2.0
`;

describe("getVersion()", () => {
  it("returns the package version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
    expect(getVersion()).toBe(pkg.version);
    expect(getVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe("parseChangelog()", () => {
  it("returns each release, newest first, with its date, sections and items", () => {
    expect(parseChangelog(SAMPLE)).toEqual([
      { version: "Unreleased", date: null, sections: [{ heading: "Added", items: ["Automatic migrations at start."] }] },
      {
        version: "0.2.0",
        date: "2027-03-01",
        sections: [
          { heading: "Added", items: ["Member list with search.", "Dues reminders.", "By email."] },
          { heading: "Fixed", items: ["The sign-in page on phones."] },
        ],
      },
      { version: "0.1.0", date: "2027-01-15", sections: [{ heading: "Changed", items: ["First release."] }] },
    ]);
  });

  it("returns no releases for an empty changelog", () => {
    expect(parseChangelog("# Changelog\n")).toEqual([]);
  });
});

describe("getReleaseNotes()", () => {
  it("parses CHANGELOG.md", () => {
    const notes = getReleaseNotes();
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0]!.sections.length).toBeGreaterThan(0);
  });
});
