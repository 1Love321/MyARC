// Tests for publishing the image (docs/specs/release-images.md). They read the workflow,
// the Compose file and the volume check as text; the pull request's own run of the
// workflow proves that both platforms build.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const IMAGE = "ghcr.io/hawkaz/myarc";

describe(".github/workflows/release.yml", () => {
  const workflow = read(".github/workflows/release.yml");

  it("runs on v* tags and on pull requests", () => {
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}tags: \["v\*"\]\n {2}pull_request:\n/m);
  });

  it("builds amd64 and arm64 with QEMU and Buildx", () => {
    expect(workflow).toContain("uses: docker/setup-qemu-action@");
    expect(workflow).toContain("uses: docker/setup-buildx-action@");
    expect(workflow).toContain("uses: docker/build-push-action@");
    expect(workflow).toMatch(/^ +platforms: linux\/amd64,linux\/arm64$/m);
  });

  it("tags the image with the version and latest", () => {
    expect(workflow).toMatch(new RegExp(`^ +images: ${IMAGE}$`, "m"));
    expect(workflow).toContain("type=semver,pattern={{version}}");
    expect(workflow).toMatch(/^ +latest=auto$/m);
  });

  it("uses only GITHUB_TOKEN with packages: write", () => {
    const permissions = [...workflow.matchAll(/^ *permissions:\n((?: {2,}\S.*\n)+)/gm)].map((m) => m[1]);
    expect(permissions).toHaveLength(1);
    expect(permissions[0].trim().split(/\n\s*/)).toEqual(["contents: read", "packages: write"]);
    const secrets = [...workflow.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]);
    expect(new Set(secrets)).toEqual(new Set(["GITHUB_TOKEN"]));
  });

  it("logs in and pushes only outside pull requests", () => {
    expect(workflow).toMatch(/if: github\.event_name != 'pull_request'\n\s+uses: docker\/login-action@/);
    expect(workflow).toContain("push: ${{ github.event_name != 'pull_request' }}");
  });
});

describe("docker-compose.yml", () => {
  const compose = read("docker-compose.yml");

  it("uses the published image with a build fallback", () => {
    expect(compose).not.toContain("myarc:local");
    const images = [...compose.matchAll(/^ +image: (\S+)$/gm)].map((m) => m[1]);
    expect(images.filter((image) => image.startsWith("ghcr.io/"))).toEqual([`${IMAGE}:latest`, `${IMAGE}:latest`]);
    expect([...compose.matchAll(/^ +image: ghcr\.io\/hawkaz\/myarc:latest\n +build: \.$/gm)]).toHaveLength(2);
    // The anchor carries the image to web and worker; init names it itself.
    expect(compose).toMatch(/^x-app: &app\n {2}image: ghcr\.io\/hawkaz\/myarc:latest\n {2}build: \.$/m);
    expect(compose).toMatch(/^ {2}init:\n {4}image: ghcr\.io\/hawkaz\/myarc:latest\n {4}build: \.$/m);
    for (const service of ["web", "worker"]) {
      expect(compose).toMatch(new RegExp(`^ {2}${service}:\\n {4}<<: \\*app$`, "m"));
    }
  });
});

describe("docker/check-volumes.sh", () => {
  it("builds the image from the checkout before starting", () => {
    const script = read("docker/check-volumes.sh");
    const build = script.indexOf("\ncompose build\n");
    expect(build).toBeGreaterThan(-1);
    expect(build).toBeLessThan(script.indexOf("\ncompose up "));
  });
});
