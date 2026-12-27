// Tests for the install scripts (docs/specs/docker.md). They run the real shell scripts
// against temporary folders, so no Docker daemon is needed.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadMasterKey } from "@/lib/secrets";

const INIT = join(import.meta.dirname, "init.sh");
const ENTRYPOINT = join(import.meta.dirname, "entrypoint.sh");
const root = mkdtempSync(join(tmpdir(), "myarc-docker-"));
let n = 0;

function emptyDir(): string {
  const dir = join(root, `secrets-${n++}`);
  return mkdtempSync(dir);
}

function init(dir: string) {
  return spawnSync("sh", [INIT, dir], { encoding: "utf8" });
}

function snapshot(dir: string) {
  return ["db-password", "master-key"].map((name) => {
    const path = join(dir, name);
    return { name, text: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs };
  });
}

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("docker/init.sh", () => {
  it("generates a database password and a master key the secrets library accepts", () => {
    const dir = emptyDir();
    const run = init(dir);
    expect(run.status, run.stderr).toBe(0);

    const password = readFileSync(join(dir, "db-password"), "utf8");
    expect(password).toMatch(/^[0-9a-f]{48}$/);
    expect(statSync(join(dir, "db-password")).mode & 0o777).toBe(0o444);

    const keyPath = join(dir, "master-key");
    expect(Buffer.from(readFileSync(keyPath, "utf8").trim(), "base64")).toHaveLength(32);
    expect(statSync(keyPath).mode & 0o777).toBe(0o400);
    vi.stubEnv("MYARC_KEY_PATH", keyPath);
    expect(loadMasterKey()).toHaveLength(32);
  });

  it.runIf(process.getuid?.() === 0)("gives the files to the node user when run as root", () => {
    const dir = emptyDir();
    expect(init(dir).status).toBe(0);
    for (const name of ["db-password", "master-key"]) {
      expect(statSync(join(dir, name)).uid).toBe(1000);
    }
  });

  it("changes nothing when run again", () => {
    const dir = emptyDir();
    expect(init(dir).status).toBe(0);
    const before = snapshot(dir);
    const again = init(dir);
    expect(again.status, again.stderr).toBe(0);
    expect(snapshot(dir)).toEqual(before);
  });

  it("never overwrites files that already exist", () => {
    const dir = emptyDir();
    writeFileSync(join(dir, "db-password"), "kept-password");
    writeFileSync(join(dir, "master-key"), "kept-key");
    expect(init(dir).status).toBe(0);
    expect(readFileSync(join(dir, "db-password"), "utf8")).toBe("kept-password");
    expect(readFileSync(join(dir, "master-key"), "utf8")).toBe("kept-key");
  });

  it("fills in only the missing file", () => {
    const dir = emptyDir();
    writeFileSync(join(dir, "master-key"), "kept-key");
    expect(init(dir).status).toBe(0);
    expect(readFileSync(join(dir, "master-key"), "utf8")).toBe("kept-key");
    expect(readFileSync(join(dir, "db-password"), "utf8")).toMatch(/^[0-9a-f]{48}$/);
  });

  it("stops without touching an empty file", () => {
    const dir = emptyDir();
    writeFileSync(join(dir, "master-key"), "");
    const run = init(dir);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("master-key");
    expect(readFileSync(join(dir, "master-key"), "utf8")).toBe("");
  });

  it("generates different values for different installs", () => {
    const a = emptyDir();
    const b = emptyDir();
    expect(init(a).status).toBe(0);
    expect(init(b).status).toBe(0);
    for (const name of ["db-password", "master-key"]) {
      expect(readFileSync(join(a, name), "utf8")).not.toBe(readFileSync(join(b, name), "utf8"));
    }
  });
});

describe("docker/entrypoint.sh", () => {
  const show = 'printf "%s\\n%s" "$DATABASE_URL" "$MYARC_KEY_PATH"';

  function entrypoint(vars: Record<string, string>) {
    const env = { ...process.env };
    delete env.DATABASE_URL;
    delete env.MYARC_KEY_PATH;
    return spawnSync("sh", [ENTRYPOINT, "sh", "-c", show], { encoding: "utf8", env: { ...env, ...vars } });
  }

  it("builds the database URL from the password next to the master key", () => {
    const dir = emptyDir();
    expect(init(dir).status).toBe(0);
    const password = readFileSync(join(dir, "db-password"), "utf8");
    const run = entrypoint({ MYARC_KEY_PATH: join(dir, "master-key") });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toBe(`postgres://myarc:${password}@db:5432/myarc\n${join(dir, "master-key")}`);
  });

  it("keeps values that are already set", () => {
    const dir = emptyDir();
    expect(init(dir).status).toBe(0);
    const url = "postgres://myarc:other@elsewhere:5432/myarc";
    const run = entrypoint({ MYARC_KEY_PATH: join(dir, "master-key"), DATABASE_URL: url });
    expect(run.stdout).toBe(`${url}\n${join(dir, "master-key")}`);
  });

  it("defaults the key path to the secrets volume", () => {
    const run = entrypoint({});
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toBe("\n/run/myarc-secrets/master-key");
  });
});

describe("docker/entrypoint.sh --migrate", () => {
  const cwd = join(import.meta.dirname, "..");
  // The database the other database tests use (CLAUDE.md), reached the way the image reaches it.
  const databaseUrl = () => process.env.DATABASE_URL || "postgres://myarc:myarc-dev-only@localhost:5432/myarc";

  function start(url: string) {
    const env = { ...process.env, DATABASE_URL: url };
    return spawnSync("sh", [ENTRYPOINT, "--migrate", "echo", "web started"], { encoding: "utf8", env, cwd });
  }

  it("applies the migrations, then runs the command", () => {
    const run = start(databaseUrl());
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toMatch(/Database migrations applied\.\n(.*\n)*web started\n$/);
  });

  it("stops with a clear message, without running the command, when migrations fail", () => {
    const url = new URL(databaseUrl());
    url.pathname = "/myarc_missing_database";
    const run = start(url.toString());
    expect(run.status).not.toBe(0);
    expect(run.stdout).not.toContain("web started");
    expect(run.stderr).toContain("Database migrations failed");
    expect(run.stderr).toContain("left the database as it was");
    expect(run.stderr).toContain("myarc_missing_database");
  });
});

describe("docker/entrypoint.sh restore", () => {
  it("runs the restore command for `docker compose run --rm worker restore`", () => {
    const run = spawnSync("sh", [ENTRYPOINT, "restore"], { encoding: "utf8", cwd: join(import.meta.dirname, "..") });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("Usage: docker compose run --rm worker restore <backup file>");
  });
});
