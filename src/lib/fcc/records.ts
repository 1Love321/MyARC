// The ULS weekly amateur file's records (docs/specs/fcc-license-data.md). Pipe-delimited lines,
// no header, CRLF, UTF-8, dates MM/DD/YYYY. Checked on December 29, 2026 against a real
// l_amat.zip (HD lines have 59 fields, EN 30, AM 18); the FCC's Public Access Database
// Definitions could not be read (www.fcc.gov refused automated access). Positions are 0-based
// here (1-based in the spec).

export const FILES = ["HD.dat", "EN.dat", "AM.dat"] as const;

/** HD: the license header. */
export const HD = { id: 1, callSign: 4, status: 5, grantedOn: 7, expiresOn: 8, cancelledOn: 9 } as const;
/** EN: an entity (the licensee, type L, or a contact). */
export const EN = { id: 1, entityType: 5, entityName: 7, firstName: 8, middleInitial: 9, lastName: 10, suffix: 11 } as const;
/** AM: the amateur operator details. */
export const AM = { id: 1, operatorClass: 5 } as const;

/** An MM/DD/YYYY date as YYYY-MM-DD, or null when blank or not a date. */
export function fccDate(value: string | undefined): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value?.trim() ?? "");
  return match ? `${match[3]}-${match[1]}-${match[2]}` : null;
}

/** The licensee's name: first, middle initial, last and suffix when there is a last name, otherwise the entity name. */
export function licenseeName(fields: string[]): string {
  const part = (i: number) => fields[i]?.trim() ?? "";
  if (!part(EN.lastName)) return part(EN.entityName);
  return [part(EN.firstName), part(EN.middleInitial), part(EN.lastName), part(EN.suffix)].filter(Boolean).join(" ");
}
