# 0024. S3 client: @aws-sdk/client-s3

Status: Accepted (December 27, 2026)

## Decision

The optional backup upload (P0-14, [backup-upload.md](../specs/backup-upload.md)) uses **@aws-sdk/client-s3** 3.1197.x (`@aws-sdk/client-s3` 3.1197.0, Apache-2.0). Tests use a local `node:http` server as the storage service, with no extra package.

## Reasons

- The issue (#30) names it. It is the reference S3 client, and MinIO, Backblaze B2, Cloudflare R2 and Wasabi document it for their S3-compatible APIs.
- It is maintained (released December 23, 2026) and Apache-2.0, which is compatible with AGPL-3.0 ([0012](0012-license.md)).
- A local HTTP server lets the tests run the real client, signing and error parsing included, without reaching a real bucket.

## Alternatives

- **minio** (Apache-2.0). Smaller, but the issue names the AWS client, and it is less used against other providers.
- **aws-sdk-client-mock** for tests. Mocks the client's `send`, so it would not test the requests the client actually makes.

## Consequences

- The client brings about 25 packages from the AWS SDK and Smithy.
- The version passed pnpm's minimum release age check, so no exception was added to `pnpm-workspace.yaml`.

## Sources

- [npm: @aws-sdk/client-s3](https://www.npmjs.com/package/@aws-sdk/client-s3), 3.1197.0 published December 23, 2026, license Apache-2.0, checked December 27, 2026
