# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/) and
[Semantic Versioning](https://semver.org/).

## [2.0.0] - 2026-12-17

### Added
- OpenAI and Anthropic providers alongside Gemini (BYOK, one interface).
- Interactive commands: `/ai-review [focus]`, `/ai-explain [path:start-end]`,
  `/ai-ignore <fingerprint>` with authorization, 👀 acknowledgement, and
  per-user rate limiting.
- Suggested changes: findings may carry an exact fix rendered as a GitHub
  ```suggestion block.
- Secret redaction: credential patterns in the diff are masked before
  analysis and reported as critical findings without republishing values.
- Path-based review policies (`PATH_POLICIES`) and monorepo scoping
  (`INCLUDE_FILES`).
- Ignore label (`IGNORE_LABEL`, default `ai-review-ignore`) to skip a PR.
- Optional outdated-thread resolution (`RESOLVE_OUTDATED`).
- Optional JSON quality report (`REPORT_PATH`) and new outputs
  (`files-reviewed`, `partial-review`, `tokens-used`).
- Parallel chunk review with bounded concurrency (`MAX_CONCURRENCY`) and
  partial-review degradation when a chunk fails.
- Raw-diff fallback when the API omits a file patch.
- Additional review languages (any language code, e.g. `fr`, `es`).
- Model-output sanitization and one JSON-repair retry.

### Changed
- Runtime is Node.js 24 (`runs.using: node24`).

## [1.0.0] - Unreleased

### Added
- Initial release: automatic PR review with Gemini, summary + inline
  comments, smart file filtering, chunking, deduplication, Arabic/English.
