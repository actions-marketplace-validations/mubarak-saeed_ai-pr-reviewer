<p align="center">
  <img src="assets/logo.svg" alt="AI PR Reviewer logo" width="160" height="160">
</p>

<h1 align="center">AI PR Reviewer</h1>

[![CI](https://github.com/mubarak-saeed/ai-pr-reviewer/actions/workflows/ci.yml/badge.svg)](https://github.com/mubarak-saeed/ai-pr-reviewer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

An open-source, **zero-server** GitHub Action that reviews Pull Requests with AI.
**BYOK — Bring Your Own Key:** you use your own API key, your code goes only to the
provider you choose, and nothing is stored outside GitHub.

## Features

- 🤖 First-pass review for bugs, security, performance, reliability, and missing tests
- 💬 One updatable summary comment + inline comments on the exact lines (no duplicates on re-runs)
- ✏️ Suggested changes: exact fixes rendered as apply-able GitHub `suggestion` blocks
- 🧹 Smart filtering: lock files, binaries, generated/minified files are skipped automatically
- 📦 Chunking for large PRs with parallel review and partial-review disclosure
- 🔐 Secret redaction: credential patterns in the diff are masked before analysis and flagged critical
- 🛡️ Prompt-injection resistant: diff/PR text is untrusted data; model output is schema-validated and sanitized
- 🌐 Review language: English, Arabic, or any language code (`fr`, `es`, …), or `auto`
- 🔌 Providers: Google Gemini (default), OpenAI, Anthropic — behind one interface
- 🗣️ Interactive commands: `/ai-review`, `/ai-review security`, `/ai-explain [path:start-end]`, `/ai-ignore <fingerprint>`
- 🏷️ Skip a PR with the `ai-review-ignore` label; optionally resolve outdated threads
- 🧭 Monorepo scoping (`INCLUDE_FILES`) and path-based review policies (`PATH_POLICIES`)
- 📊 Optional JSON quality report for artifacts/dashboards

## Quick start

1. Get a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey)
   (or an OpenAI/Anthropic key).
2. Add it to your repository as a secret named `GEMINI_API_KEY`
   (**Settings → Secrets and variables → Actions**).
3. Add `.github/workflows/ai-review.yml`:

```yaml
name: AI PR Review

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
  issue_comment:
    types: [created]

permissions:
  contents: read
  pull-requests: write
  issues: write

concurrency:
  group: ai-pr-review-${{ github.event.pull_request.number || github.event.issue.number }}
  cancel-in-progress: true

jobs:
  ai-review:
    # Commands only run for PR comments; automatic review runs on PR events.
    if: github.event_name == 'pull_request' || github.event.issue.pull_request
    runs-on: ubuntu-latest
    steps:
      - name: Review pull request with AI
        uses: mubarak-saeed/ai-pr-reviewer@main
        with:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          AI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          PROVIDER: gemini
          LANGUAGE: ar
          REVIEW_MODE: both
```

That's it — open a PR and the review appears as a comment. More examples: [`examples/`](examples/)
(Arabic review, monorepo, security gate).

> **Version pinning:** examples use `@main` until the first tagged release.
> Once `v2` is published, pin to `@v2` (or a full commit SHA) for stability.

> **Fork PRs:** GitHub does not pass secrets to workflows from forks, so the action
> cannot review fork PRs with your key. This is intentional; do not switch to
> `pull_request_target` with untrusted code checkout.

## Commands

Comment on a pull request (repository owners, members, and collaborators only;
rate-limited per user; the bot acknowledges with 👀):

| Command | Effect |
|---|---|
| `/ai-review` | Re-review the latest diff |
| `/ai-review security` | Re-review with a security focus (`performance`, `correctness`, `tests`, `reliability` also work) |
| `/ai-explain` | Explain the purpose, main changes, and risks |
| `/ai-explain path/to/file.ts` | Explain one file's changes |
| `/ai-explain path/to/file.ts:10-25` | Explain a line range |
| `/ai-ignore <fingerprint>` | Suppress one finding in future runs (fingerprint shown in its inline comment) |

## Inputs

| Input | Required | Default | Description |
|---|---:|---|---|
| `GITHUB_TOKEN` | ✅ | — | Token to read the PR and publish comments |
| `AI_API_KEY` | ✅ | — | Provider API key, from GitHub Secrets only |
| `PROVIDER` | | `gemini` | `gemini`, `openai`, or `anthropic` |
| `MODEL` | | provider default | e.g. `gemini-2.5-flash`, `gpt-4o-mini`, `claude-sonnet-4-5` |
| `LANGUAGE` | | `en` | Language code (`en`, `ar`, `fr`, …) or `auto` |
| `EXCLUDE_FILES` | | — | Extra glob patterns, comma/newline separated |
| `INCLUDE_FILES` | | — | When set, only matching files are reviewed (monorepo scoping) |
| `PATH_POLICIES` | | — | One per line: `<glob> :: <instruction>` |
| `CUSTOM_PROMPT` | | — | Extra team instructions (cannot override safety rules) |
| `REVIEW_MODE` | | `both` | `summary`, `inline`, or `both` |
| `MAX_FILES` | | `50` | Max files reviewed after filtering |
| `MAX_DIFF_CHARS` | | `200000` | Max diff size sent to the model |
| `MAX_INLINE_COMMENTS` | | `20` | Max inline comments per run |
| `MAX_CONCURRENCY` | | `2` | Max parallel AI chunk requests |
| `MIN_SEVERITY` | | `low` | `info`…`critical` |
| `MIN_CONFIDENCE` | | `0.60` | Minimum finding confidence (0–1) |
| `FAIL_ON_SEVERITY` | | — | Fail the check at/above this severity |
| `INCLUDE_DRAFTS` | | `false` | Review draft PRs |
| `RESOLVE_OUTDATED` | | `false` | Resolve inline threads whose finding disappeared |
| `REPORT_PATH` | | — | Write a JSON quality report to this path |
| `IGNORE_LABEL` | | `ai-review-ignore` | PRs with this label are skipped |
| `TIMEOUT_SECONDS` | | `120` | Per-request provider timeout |

## Outputs

| Output | Description |
|---|---|
| `findings-count` | Number of findings reported |
| `risk-level` | `low`, `medium`, `high`, or `critical` |
| `files-reviewed` | Files reviewed after filtering |
| `partial-review` | `true` when files/chunks were skipped |
| `tokens-used` | Total provider tokens, when reported |

## Example summary comment

```markdown
## 🤖 AI PR Review

**Overall risk:** high
**Reviewed commit:** `a1b2c3d`
**Provider / Model:** gemini / gemini-2.5-flash
**Files reviewed:** 6 · **Skipped:** 4 · **Tokens:** 12345

### Summary
The change is generally focused, but one authorization path needs attention.

### Findings (1)
| Severity | Category | Location | Finding |
|---|---|---|---|
| 🟠 High | security | `src/api/orders.ts:58` | Order lookup does not verify ownership |
```

## How it works

```
PR event / command → fetch diff (Octokit, raw-diff fallback)
→ filter lock/binary/generated → redact secrets → prioritize → chunk
→ AI provider (BYOK, parallel chunks, JSON repair retry)
→ validate + sanitize → deduplicate (fingerprints + ignore registry)
→ update summary comment + publish inline review (+ suggestions)
```

- The summary comment carries a hidden marker and is **updated**, not re-posted.
- Inline findings carry a fingerprint; re-runs never duplicate them, and
  `/ai-ignore` suppresses a finding permanently for that PR.
- Stateless: no server, no database, no code retention by this project. Your diff
  (after secret redaction) is sent only to the provider you configured, under
  that provider's data policy.

## Permissions

```yaml
permissions:
  contents: read
  pull-requests: write
  issues: write
```

The action never pushes commits, never approves PRs, and requests changes
only as ordinary comments (`COMMENT` review event).

## Privacy & security

See [SECURITY.md](SECURITY.md). In short: BYOK, zero-server, secret redaction,
prompt-injection resistance, least-privilege permissions, and safe fork behavior.

## Limitations

- AI review is a first pass, not a replacement for human review or static analysis.
- Findings can be wrong; verify before applying changes, including suggestions.
- Very large PRs are reviewed partially (disclosed in the summary).
- Fork PRs cannot be reviewed with repository secrets.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `AI_API_KEY is required` | Secret missing or not passed to the action (fork PRs never receive secrets) |
| `AI provider request failed (401/403)` | Invalid key or key without access to the chosen model |
| `AI provider request failed (404)` | Unknown `MODEL` for the provider |
| Rate-limit errors | Provider quota; lower `MAX_CONCURRENCY`/`MAX_DIFF_CHARS` or wait |
| No inline comments | `REVIEW_MODE=summary`, findings below thresholds, or lines not in the diff (they still appear in the summary) |
| Review skipped | Draft PR (`INCLUDE_DRAFTS`), ignore label, or no reviewable files after filtering |
| Commands ignored | Commenter is not owner/member/collaborator, or rate limit reached |

## Development

Requires Node.js 24+.

```bash
npm install
npm test          # unit + integration tests (node:test, mocked GitHub/provider)
npm run typecheck
npm run build     # bundles to dist/index.js via @vercel/ncc
node eval/run.mjs # validate the evaluation dataset
```

`dist/` is committed, as GitHub Actions requires. CI verifies it is up to date.
See [CONTRIBUTING.md](CONTRIBUTING.md) for adding providers.

## Support & contributing

- 🐛 Found a bug or have an idea? [Open an issue](https://github.com/mubarak-saeed/ai-pr-reviewer/issues/new/choose).
- 💬 Questions and usage help: [Discussions](https://github.com/mubarak-saeed/ai-pr-reviewer/discussions).
- 🤝 Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
- ⭐ If this action saves you review time, a star helps other teams find it.

## License

[MIT](LICENSE)
