# Contributing

Thanks for helping. The project has one goal: **precise store-rejection checks with as few false positives as possible**.

## Setup

```bash
npm ci
npm run check   # typecheck + tests + bundle
```

Requires Node 20+. There are no runtime dependencies and none should be added; `typescript`, `esbuild` and `@types/node` are dev-only.

## Layout

- `src/rules/ios.js`, `android.js`, `meta.js`: one function per rule family, each returns findings.
- `src/scan.js`: runs the rules, applies `--platform` and `--ignore`, sorts and de-duplicates.
- `src/report.js`, `src/github.js`: text/JSON/Markdown output, annotations, PR comment upsert.
- `src/cli.js`, `src/action.js`: the two entry points (bundled to `dist/cli.js` and `dist/index.js`).
- `test/`: `node:test` suites that build throwaway projects in a temp folder.

## Adding or changing a rule

1. Write the failing test first, including at least one case that must **not** fire (comment, test file, debug-only config, guarded code).
2. Keep the rule static and deterministic: no network, no executing project code.
3. Prefer missing an edge case over flagging correct code.
4. Do not put real credentials in tests. Build secret-like strings at runtime (see `test/meta.test.js`) so push protection stays quiet.
5. Add a row to the rule table in the README.

## Pull requests

- Run `npm run check` and commit the rebuilt `dist/`; CI fails when `dist/` is stale.
- Keep the diff focused on one change.
