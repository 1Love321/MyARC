/**
 * The only environment variables MyARC reads (P0-04, ADR 0003). Every other
 * setting lives in the database. Read them through `env` so there is one place
 * to look; `findEnvReads` is what the test in env.test.ts uses to enforce it.
 */
export const ALLOWED_ENV = ["DATABASE_URL", "MYARC_KEY_PATH", "NODE_ENV", "PORT"] as const;
export type AllowedEnv = (typeof ALLOWED_ENV)[number];

export const env = {
  get databaseUrl(): string | undefined {
    return process.env.DATABASE_URL || undefined;
  },
  get keyPath(): string | undefined {
    return process.env.MYARC_KEY_PATH || undefined;
  },
  get nodeEnv(): string | undefined {
    return process.env.NODE_ENV || undefined;
  },
  get port(): string | undefined {
    return process.env.PORT || undefined;
  },
};

const allowed = new Set<string>(ALLOWED_ENV);
const envAccess = /\bprocess\s*(?:\?\.|\.)\s*env\b|\bprocess\s*(?:\?\.)?\s*\[\s*["'`]env["'`]\s*\]/g;
const allowedAccess = /^\s*(?:(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)|(?:\?\.)?\s*\[\s*(["'`])([A-Za-z_$][\w$]*)\2\s*\])/;
// The global `process` is enough, so any import of the process module is reported,
// as is destructuring `env` from `process`.
const otherForms = [
  /\bimport\b[^;]*?\bfrom\s*["'](?:node:)?process["']/g,
  /\b(?:require|import)\s*\(\s*["'](?:node:)?process["']\s*\)/g,
  /\{[^}]*\benv\b[^}]*\}\s*=\s*process\b/g,
];

/** Returns a short description of each environment read in `source` that isn't allowed. */
export function findEnvReads(source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(envAccess)) {
    const rest = source.slice(match.index + match[0].length);
    const access = allowedAccess.exec(rest);
    const name = access?.[1] ?? access?.[3];
    if (name && allowed.has(name)) continue;
    hits.push(lineAt(source, match.index));
  }
  for (const pattern of otherForms) {
    for (const match of source.matchAll(pattern)) hits.push(lineAt(source, match.index));
  }
  return hits;
}

function lineAt(source: string, index: number): string {
  const line = source.slice(0, index).split("\n").length;
  const text = source.split("\n")[line - 1]?.trim() ?? "";
  return `line ${line}: ${text}`;
}
