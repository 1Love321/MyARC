// The running version and its release notes (P0-15, docs/specs/upgrades.md). The version is
// package.json's; the notes come from CHANGELOG.md in the Keep a Changelog format.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../../package.json" with { type: "json" };

export interface ReleaseSection {
  heading: string;
  items: string[];
}

export interface Release {
  /** A version such as 0.2.0, or "Unreleased". */
  version: string;
  /** The release date as YYYY-MM-DD, or null when there is none. */
  date: string | null;
  sections: ReleaseSection[];
}

export function getVersion(): string {
  return pkg.version;
}

const RELEASE = /^## \[?([^\]\s]+)\]?(?:\s+-\s+(\d{4}-\d{2}-\d{2}))?\s*$/;
const SECTION = /^### (.+?)\s*$/;
// A list item, nested or not; nested items are kept as items of their own.
const ITEM = /^\s*[-*] (.*)$/;
const CONTINUATION = /^\s+(\S.*)$/;

/** Parses a Keep a Changelog file into releases, in the file's order (newest first). */
export function parseChangelog(text: string): Release[] {
  const releases: Release[] = [];
  let release: Release | undefined;
  let section: ReleaseSection | undefined;
  for (const line of text.split(/\r?\n/)) {
    const releaseMatch = RELEASE.exec(line);
    if (releaseMatch) {
      release = { version: releaseMatch[1]!, date: releaseMatch[2] ?? null, sections: [] };
      releases.push(release);
      section = undefined;
      continue;
    }
    if (!release) continue;
    const sectionMatch = SECTION.exec(line);
    if (sectionMatch) {
      section = { heading: sectionMatch[1]!, items: [] };
      release.sections.push(section);
      continue;
    }
    if (!section) continue;
    const item = ITEM.exec(line);
    const continuation = CONTINUATION.exec(line);
    if (item) section.items.push(item[1]!.trim());
    else if (continuation && section.items.length > 0) {
      section.items[section.items.length - 1] += ` ${continuation[1]!.trim()}`;
    }
  }
  return releases;
}

/** The release notes from CHANGELOG.md in the working folder (/app in the image). */
export function getReleaseNotes(): Release[] {
  return parseChangelog(readFileSync(join(process.cwd(), "CHANGELOG.md"), "utf8"));
}
