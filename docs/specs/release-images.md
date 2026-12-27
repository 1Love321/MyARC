# Publish amd64 and arm64 images

Requirements: P0-01
Issue: #10

## The job

When the maintainer tags a release, GitHub builds the MyARC image for amd64 and arm64 and publishes it, so a club installs on a cloud VM or a 64-bit Raspberry Pi without building anything.

## Who uses it

The maintainer, who tags releases, and the administrator, whose `docker compose up -d` pulls the published image. No member sees it.

## Acceptance criteria

1. `.github/workflows/release.yml` runs on a pushed tag matching `v*`, sets up QEMU and Buildx, and builds for `linux/amd64` and `linux/arm64`.
2. On a tag `vX.Y.Z` it pushes `ghcr.io/hawkaz/myarc:X.Y.Z` and `ghcr.io/hawkaz/myarc:latest` (one multi-arch manifest for both platforms).
3. The workflow uses only `GITHUB_TOKEN`: its permissions are `contents: read` and `packages: write`, and it reads no other secret.
4. On a pull request the same workflow builds both platforms and pushes nothing (no registry login, `push: false`).
5. In `docker-compose.yml` the `init`, `web` and `worker` services use `ghcr.io/hawkaz/myarc:latest` and keep `build: .`, so the published image is pulled when it exists and the image is built from source when it doesn't, or with `docker compose up -d --build`.
6. `docker/check-volumes.sh` builds the image from the checkout before starting, so CI tests the pull request's code and never a published image.

Criteria 1 to 6 are checked by `docker/release.test.ts`; criterion 4 is proved by the pull request's own run of the workflow.

## Screens and states

None.

## Settings

None.

## Out of scope

- Pushing a tag or publishing a release (the maintainer does that).
- Signing images and the install guide (#33).
- Pinning a version in Compose: administrators follow `latest`; the install guide (#33) can explain pinning.

## Assumptions

- Pull request builds run on every pull request, like CI, so a change that breaks the arm64 build is caught before a release.
- The Next.js build runs once on the runner's own platform (`--platform=$BUILDPLATFORM`) and only production dependencies install under QEMU, because the build output is plain JavaScript; this keeps the arm64 build from compiling the app under emulation.
- Buildx caches layers in the GitHub Actions cache (`type=gha`).
- Tags come from `docker/metadata-action`: `{{version}}` without the `v`, and `latest` only for tags that aren't pre-releases (such as `v1.0.0-rc.1`).
- Release tags are semantic versions (`vX.Y.Z`, optionally with a pre-release suffix). A `v*` tag that isn't one, such as `vnext`, gets no image tag and the run fails rather than publishing something unnamed.
- The image name is lower case (`ghcr.io/hawkaz/myarc`) because registries require it.
- Dependabot already updates the actions used (the `github-actions` ecosystem), so they are pinned to release tags like the CI workflow, not to commit hashes.
