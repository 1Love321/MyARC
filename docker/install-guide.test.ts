// Checks docs/install.md against the files it describes (docs/specs/install-guide.md, #33).
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guidePath = resolve(root, "docs/install.md");
const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const guide = read(guidePath);
const compose = read(resolve(root, "docker-compose.yml"));

const shellBlocks = [...guide.matchAll(/```(?:sh|bash|shell)\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");
const commands = shellBlocks.join("\n");
const composeServices = [...compose.matchAll(/^ {2}([a-z][a-z-]*):\s*$/gm)].map((match) => match[1]);
const composeVolumes = compose.slice(compose.search(/^volumes:/m)).match(/myarc-[a-z-]+/g) ?? [];

describe("docs/install.md", () => {
  it("covers a cloud VM and a 64-bit Raspberry Pi from Docker to the wizard", () => {
    expect(guide).toMatch(/^## .*cloud (VM|virtual machine)/im);
    expect(guide).toMatch(/^## .*Raspberry Pi/im);
    expect(guide).toMatch(/64-bit/);
    expect(commands).toContain("curl -fsSL https://get.docker.com -o get-docker.sh");
    expect(commands).toContain("https://raw.githubusercontent.com/hawkaz/MyARC/main/docker-compose.yml");
    expect(commands).toMatch(/^docker compose up -d --wait web worker$/m);
    expect(guide).toContain("http://localhost:3000/install");
    expect(guide).toMatch(/wizard/i);
    // The wizard signs the administrator in (#103): no workaround, and email is the next step.
    expect(guide).not.toMatch(/doesn't work yet/i);
    expect(guide).toMatch(/you are signed in/i);
    expect(guide).toMatch(/set up the club's email: go to \*\*Settings\*\*, then \*\*Email\*\*/);
  });

  it("covers backups, upgrades and where the master key lives, linking the operations docs", () => {
    expect(guide).toContain("](operations/backup.md)");
    expect(guide).toContain("](operations/upgrade.md)");
    expect(guide).toContain("master-key");
    expect(guide).toContain("myarc-secrets");
  });

  it("copies backups off the server with the same command as docs/operations/backup.md, which doesn't nest a folder when run twice (#104)", () => {
    const copy = "docker compose cp worker:/var/lib/myarc/backups/. ./myarc-backups";
    expect(commands.split("\n").map((line) => line.trim())).toContain(copy);
    expect(read(resolve(root, "docs/operations/backup.md"))).toContain(`\n${copy}\n`);
  });

  it("puts every command in its own block and never edits a file", () => {
    expect(shellBlocks.length).toBeGreaterThan(5);
    for (const block of shellBlocks) {
      expect(block.trim().split("\n"), block).toHaveLength(1);
    }
    expect(commands).not.toMatch(/\b(nano|vim?|emacs|sed -i|tee)\b|[^2]>/);
  });

  it("names only services and volumes that docker-compose.yml has", () => {
    const named = [...commands.matchAll(/docker compose (?:run --rm|logs|restart|stop|cp) (?:-f )?([a-z-]+)/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const service of named) expect(composeServices).toContain(service);
    for (const volume of guide.match(/myarc-[a-z]+(?=`)/g) ?? []) expect(composeVolumes).toContain(volume);
  });

  it("links only to files that exist", () => {
    const links = [...guide.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map((match) => match[1] ?? "").filter((link) => !/^[a-z]+:/.test(link));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(existsSync(resolve(dirname(guidePath), link)), link).toBe(true);
  });
});

describe("README.md", () => {
  const readme = read(resolve(root, "README.md"));
  it("links to the install guide and no longer says there is no code", () => {
    expect(readme).toContain("](docs/install.md)");
    expect(readme).not.toMatch(/no code yet/i);
  });
});
