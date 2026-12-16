# Security Policy

## Reporting a vulnerability

Please report security issues privately via GitHub Security Advisories
("Report a vulnerability" on the Security tab) instead of a public issue.
We aim to acknowledge reports within 7 days.

## Security model

- **Zero-server / stateless:** the action runs only inside your GitHub Actions
  runner. This project operates no backend and stores no code or reviews.
- **BYOK:** your diff is sent only to the AI provider you configure, using
  your own API key from GitHub Secrets. Keys are masked in logs and never
  written to comments, artifacts, or reports.
- **Secret redaction:** common credential patterns in the diff are redacted
  before analysis and flagged as critical findings (value never republished).
  This complements, and does not replace, GitHub secret scanning.
- **Prompt injection:** PR title, body, comments, and diff are treated as
  untrusted data. Model output is schema-validated and sanitized (HTML,
  images, and links stripped) before posting.
- **Least privilege:** `contents: read`, `pull-requests: write`,
  `issues: write`. The action never pushes commits and never approves PRs.
- **Fork PRs:** secrets are not available to fork workflows; the action
  fails/skips safely. Do not use `pull_request_target` with untrusted checkout.
- **Commands:** `/ai-*` commands require owner/member/collaborator
  association, ignore bots, and are rate-limited per user.
