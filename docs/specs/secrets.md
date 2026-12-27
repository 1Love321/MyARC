# Master key and secrets

Requirements: P0-04
Issue: #3

## The job

Give the server one place to load the master key, encrypt and decrypt stored secrets (API keys, passwords) and derive purpose-specific keys, so no setting has to come from an environment variable.

## Who uses it

Server code only: the settings store, sign-in ([0016](../adr/0016-sign-in.md)) and later modules. No member sees it.

## Acceptance criteria

1. Given `MYARC_KEY_PATH` names a file holding 32 random bytes in base64, `loadMasterKey()` returns those 32 bytes.
2. When the file is missing, `loadMasterKey()` throws a `MasterKeyError` whose message names the path. When `MYARC_KEY_PATH` is unset, the error names `MYARC_KEY_PATH`.
3. When the file holds anything other than 32 bytes in base64 (wrong length, invalid characters, empty), `loadMasterKey()` throws a `MasterKeyError` whose message names the path and doesn't contain the file's contents.
4. `encryptSecret(text)` returns a string starting with the version prefix `v1:`; `decryptSecret` of that string returns the original text, including empty and non-ASCII text.
5. Encrypting the same text twice gives different results (a random 12-byte nonce each time), and the cipher is AES-256-GCM.
6. Changing any byte of the nonce, ciphertext or authentication tag, truncating the value, using an unknown version prefix, or decrypting with a different master key makes `decryptSecret` throw a `SecretDecryptError`.
7. `deriveKey(purpose)` returns a 32-byte HKDF-SHA-256 subkey of the master key with `purpose` as the info string; the same purpose gives the same key, different purposes give different keys, and an empty purpose is rejected.
8. A test scans every file in `src/` and fails if any code reads `process.env` other than `DATABASE_URL`, `MYARC_KEY_PATH`, `NODE_ENV` and `PORT`, including bracket access, destructuring, passing `process.env` whole and importing `env` from `node:process`.
9. Tests write a freshly generated key to a temporary directory; a test fails if any file tracked in the repository is a master key file (its whole content is 32 bytes in base64).

## Screens and states

None.

## Settings

None. `MYARC_KEY_PATH` and `DATABASE_URL` are the only deployment values outside the database ([0003](../adr/0003-configuration.md)); `NODE_ENV` and `PORT` are set by the runtime.

## Out of scope

- Generating the key file on first run and the install volume that holds it (issue #9). `generateMasterKey()` is provided for it and for tests.
- Rotating the master key.
- The settings table that stores encrypted values.

## Assumptions

- Secrets are encrypted with a subkey derived from the master key (`deriveKey("myarc:secret-encryption")`), not with the master key itself, so the master key is never used directly by two algorithms.
- The stored format is `v1:` followed by base64url of nonce (12 bytes), ciphertext and tag (16 bytes). The prefix `v1:` is passed as additional authenticated data, so it can't be altered without detection.
- HKDF uses an empty salt; the master key is already uniformly random.
- `deriveKey` uses `purpose` verbatim as the info string, so the sign-in secret is `deriveKey("myarc:better-auth")`, matching [0016](../adr/0016-sign-in.md). Purposes start with `myarc:` by convention.
- The key is read once per path and kept in memory for the life of the process.
- The scan also reports any import or `require` of the `process` module (the global `process` is enough), destructuring `env` from `process`, `process["env"]` and optional chaining. It checks `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` and `.cjs` files, comments included.
- All environment reads go through `src/lib/env.ts`; the scan still allows the four names anywhere, as the issue states.
- `.gitignore` ignores every `secrets/` folder, so it gets one exception, `!src/lib/secrets/`, for the library CLAUDE.md names.
- Node's built-in `node:crypto` is used; no new library.
