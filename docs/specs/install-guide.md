# Install guide for a cloud VM and a Raspberry Pi

Requirements: P0-01, Phase 0 exit criteria
Issue: #33

## The job

A club volunteer with no developer background installs MyARC on a cloud virtual machine or a 64-bit Raspberry Pi by following plain steps in `docs/install.md`, and reaches the first-run wizard in the browser.

## Who uses it

The volunteer who installs and looks after the club's server (the administrator).

## Acceptance criteria

1. `docs/install.md` has a section for a cloud VM and one for a 64-bit Raspberry Pi, and walks through: install Docker, download the Compose file from `https://raw.githubusercontent.com/hawkaz/MyARC/main/docker-compose.yml`, `docker compose up -d` (as `docker compose up -d --wait web worker`, the form CI runs), open the browser, run the wizard at `/install`.
2. It covers backups, upgrades and where the master key lives (the `master-key` file in the `myarc-secrets` volume, also inside every backup), linking `docs/operations/backup.md` and `docs/operations/upgrade.md`.
3. Every shell code block holds exactly one command, so each can be copied on its own; no step opens a text editor or changes a file with `sed -i`, `tee` or `>`.
4. Every `docker compose` service and every volume the guide names exists in `docker-compose.yml`.
5. Every relative link in the guide points to a file in the repository.
6. `README.md` links to `docs/install.md`, and its status line no longer says there is no code.

Criteria 1 to 6 are checked by `docker/install-guide.test.ts`.

## Screens and states

None. The guide points at existing screens: the first-run wizard (`/install`, [install-wizard.md](install-wizard.md)) and sign-in.

## Settings

None.

## Out of scope

- HTTPS, a domain name and a reverse proxy: nothing in Phase 0 sets them up yet, and the club address (`club.address`) has no screen to change it.
- Installing on Windows or macOS servers, 32-bit Raspberry Pi OS, or without Docker.
- Restoring and S3 upload steps beyond linking `docs/operations/backup.md`.

## Assumptions

- Docker is installed with Docker's convenience script (`get.docker.com`), which covers Ubuntu, Debian and 64-bit Raspberry Pi OS in one command; the guide links Docker's own pages for anyone who prefers the package-repository steps.
- No release has been tagged yet, so `ghcr.io/hawkaz/myarc` has no published image. With only the Compose file, `docker compose up -d` can neither pull nor build. Until the first release, the guide gives a second way: clone the repository, so Compose builds the image from source (slow on a Raspberry Pi). Upgrading that way is `git pull` and `docker compose up -d --build`.
- The volunteer reaches MyARC through an SSH tunnel (`ssh -L 3000:localhost:3000 ...`) to `http://localhost:3000`, on both the VM and the Raspberry Pi. Reasons: the club address defaults to `http://localhost:3000` and sign-in refuses any other origin; the wizard has no password, so whoever opens it first creates the club; and passkeys need a secure context, which `localhost` is. The guide tells the volunteer not to open port 3000 in the cloud firewall.
- Signing in after the wizard needs an email transport, and the email settings screen needs a signed-in administrator; Phase 0 has no way yet to set email before the first sign-in. The guide says so plainly instead of describing steps that don't work, and the pull request reports it.
- Sample hardware advice (a Raspberry Pi 4 or 5 with 4 GB, a VM with 2 GB of memory) is a suggestion, not a measured minimum.
- Sample values only: the server address `203.0.113.10` (a documentation address) and the user name `club`.
- The guide starts MyARC with `docker compose up -d --wait web worker`, the form `docker/check-volumes.sh` runs in CI, rather than plain `docker compose up -d --wait`, which also waits on the one-shot `init` service.
- Backups are copied off the server in two steps: `docker compose cp worker:/var/lib/myarc/backups/. ./myarc-backups` on the server (the trailing `/.` copies the files into the folder, so running it again doesn't nest a second folder), then `scp` from the volunteer's computer. `docs/operations/backup.md` still shows the form without `/.`; that is left to its own change.
