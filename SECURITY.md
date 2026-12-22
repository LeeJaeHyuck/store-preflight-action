# Security Policy

## Supported versions

The latest `v1.x` release receives fixes.

## Reporting a vulnerability

Please report privately through GitHub: **Security** tab, then **Report a vulnerability** on this repository.
Do not open a public issue for security problems. You can expect an acknowledgement within a few days.

## Scope notes

- The tool only reads files in the folder you point it at and never executes project code.
- It makes no network requests as a CLI. As a GitHub Action it calls only the GitHub API of the current repository, to post the optional PR comment.
- Findings that match credentials are redacted in every output (only the first characters are shown).
