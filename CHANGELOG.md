# Changelog

All notable changes to MyARC are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The admin area shows these notes for each version.

## [Unreleased]

### Added

- One Docker image for the web app and the worker, started with `docker compose up -d`; the database password and master key are generated on first start.
- An install guide for a cloud VM and a 64-bit Raspberry Pi (`docs/install.md`).
- The web container applies database migrations before it starts serving, and the worker waits for them. A failed migration stops the container and leaves the database as it was.
- Club tenancy with row-level security, encrypted secrets and a hash-chained audit log.
- Interface text in message files, and the first interface components.
