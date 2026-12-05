# Changelog

## [3.0.4] - 2026-12-03

### Changed

- Use `hformen` to serialize default `application/x-www-form-urlencoded` request bodies.
- Remove the obsolete form A/B benchmark harness and its `ufo` development dependency; retain the current stage and controlled native-comparison harnesses.
- Update `@hyperttp/types` to `^0.5.8` and development tooling dependencies.

### Fixed

- Read only own enumerable content-type headers and preserve metadata updates when the default body setter creates the request.
- Avoid mutating a request returned by a custom `setBody` callback.

### Tests

- Add native-form compatibility coverage for records, iterable bodies, UTF-16 values and keys, conversion errors, frozen requests, and FormParams bodies.

### Tooling

- Add explicit Node.js, Bun, Deno, and headless Chromium test commands plus a sequential four-runtime matrix; preserve the existing `test` command.
- Merge the base test configuration into a separate Playwright browser configuration, align the browser provider with Vitest 5.1.2, and document setup and commands in English and Russian.
- Add root-level `tsconfig.test.json` and include source and test typechecking in the `typecheck` command.
- Add GitHub Actions quality/build checks and Node.js, Bun, Deno, and Chromium runtime jobs; create a missing `v<version>` tag only after all required jobs succeed on a push to `main`, without replacing existing tags.

## [2.0.1] - 2026-11-02

### Changed

- Updated the `@hyperttp/types` peer dependency to `^0.4.2`.
- Updated `oxfmt` to `^0.75.0` and `oxlint` to `^1.90.0`.
- Explicitly set the serializer plugin execution mode to `blocking` in the `FORMAT` phase.

### Fixed

- Preserved `TInput` in internal request helpers to avoid type incompatibilities between `SendRequest<TInput>` and `SendRequest<unknown>`.

### Tests

- Added coverage for the plugin name, execution phase, blocking mode, and activation predicate.

## [2.0.0] - 2026-08-22

### Changed

- **Breaking:** Migrated the serializer plugin to the Core v2 universal request/response envelope.
- **Breaking:** Updated the `@hyperttp/types` peer dependency to `^0.3.0`.
- Serializer hooks now operate on protocol-neutral `SendRequest`, `UniversalResponse`, and `RequestContext` values.
- Request and response data now follow the Core v2 `input`, `metadata`, and `data` envelope fields.
