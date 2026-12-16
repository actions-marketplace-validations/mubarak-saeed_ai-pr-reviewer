# Contributing

Thanks for helping improve AI PR Reviewer.

## Development setup

Requires Node.js 24+.

```bash
npm install
npm test
npm run typecheck
npm run build   # rebuilds dist/ via @vercel/ncc; commit dist/ with source changes
```

CI verifies typecheck, tests, and that `dist/` is up to date.

## Adding a provider

1. Implement `AiProvider` in `src/providers/<name>.ts` (see `gemini.ts`).
   Use `fetchWithRetry` for timeout/retry behavior and `parseReviewResponse`
   for schema validation. Never log the API key.
2. Register it in `src/providers/index.ts` and `DEFAULT_MODELS` in `src/config.ts`.
3. Add the name to `PROVIDER` validation and document it in README + `action.yml`.
4. Add a mocked-fetch test in `tests/providers.test.ts`.

## Pull requests

- Keep changes focused; add tests for new behavior.
- Rebuild and commit `dist/` (`npm run build`).
- Describe user-visible changes in `CHANGELOG.md` under Unreleased.

## Code of Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
