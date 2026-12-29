# 0026. No Ham Club Online import preset

Status: Accepted (December 29, 2026)

## Decision

MyARC has no import preset for Ham Club Online. A club moving from it exports its members to CSV and uses the general import wizard (P1-21), matching each column once. The maintainer decided this on December 29, 2026, closing open item [#37](https://github.com/hawkaz/MyARC/issues/37). The preset issue, [#147](https://github.com/hawkaz/MyARC/issues/147), is closed as not planned.

## Reasons

Ham Club Online's export format isn't published, and nobody building MyARC could see a real export. A preset built on a guessed format would break on the first real file. The general wizard already maps columns, previews the import and lists every error by row.

## Trade-offs

Clubs leaving Ham Club Online do the column mapping themselves. A preset can be added later from a real export's column names, through a new decision that supersedes this one.
