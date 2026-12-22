# StorePreflight

[![CI](https://github.com/LeeJaeHyuck/store-preflight-action/actions/workflows/ci.yml/badge.svg)](https://github.com/LeeJaeHyuck/store-preflight-action/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen)
![Node 20+](https://img.shields.io/badge/node-20%2B-blue)

Catch the most common **App Store and Google Play rejection causes before you submit**.
Works for Expo, React Native, native iOS and native Android projects.

- **Deterministic**: plain static checks, same input gives the same result.
- **Offline and free**: no API keys, no network calls, nothing leaves your machine or runner.
- **Fast**: zero runtime dependencies, a single bundled file, finishes in well under a second.
- **Low noise**: every rule is tuned for precision and skips tests, mocks, examples, comments, `Pods/`, `build/` and debug-only manifests.

## Quick start (30 seconds)

Add `.github/workflows/store-preflight.yml`:

```yaml
name: StorePreflight
on: [pull_request]

permissions:
  contents: read
  pull-requests: write   # lets the action post/update its summary comment

jobs:
  preflight:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: LeeJaeHyuck/store-preflight-action@v1
        with:
          fail-on: high        # none | critical | high | medium
```

You get a summary comment on the pull request (updated in place on every push), inline annotations on the exact file and line, and a merge gate.

### Inputs

| Input | Default | Description |
| --- | --- | --- |
| `path` | `.` | Folder to scan, relative to the workspace (useful in monorepos). |
| `platform` | `all` | `all`, `ios` or `android`. |
| `fail-on` | `high` | Fail the job at this severity or above: `none`, `critical`, `high`, `medium`. |
| `ignore` | | Comma or newline separated rule ids or path globs to skip. |
| `comment` | `true` | Post or update the PR summary comment. |
| `github-token` | `${{ github.token }}` | Token for the comment. |

### Outputs

| Output | Description |
| --- | --- |
| `critical-count` | Number of critical issues. |
| `high-count` | Number of high severity issues. |
| `total-count` | Total number of issues. |
| `passed` | `true` when nothing reached the `fail-on` severity. |

## What it checks

| Rule id | Severity | What it catches |
| --- | --- | --- |
| `ios-privacy-manifest-missing` | high | Native code uses a required-reason API (UserDefaults, file timestamps, system boot time, disk space, active keyboards) but no `PrivacyInfo.xcprivacy` exists. |
| `ios-privacy-api-undeclared` | high | A manifest exists but does not declare the category the code uses. Expo `ios.privacyManifests` counts as a declaration. |
| `ios-permission-text` | high / medium | `NS*UsageDescription` is empty or a placeholder (high), or the generic `Allow $(PRODUCT_NAME) to access your camera` default (medium). Reads `Info.plist` and `app.json` `ios.infoPlist`. |
| `ios-ats-arbitrary-loads` | medium | `NSAllowsArbitraryLoads` is `true`. |
| `android-risky-permission` | high | `READ_SMS`, `SEND_SMS`, `RECEIVE_SMS`, call log permissions, `QUERY_ALL_PACKAGES`, `MANAGE_EXTERNAL_STORAGE`, `ACCESS_BACKGROUND_LOCATION`, `REQUEST_INSTALL_PACKAGES` in the manifest or Expo `android.permissions`. Honors `tools:node="remove"` and `blockedPermissions`. |
| `android-target-sdk` | high | `targetSdkVersion` below 35 in Gradle (literals, `ext`, `gradle.properties`), `expo-build-properties`, or implied by Expo SDK 52 and older. |
| `android-debuggable` | critical | `android:debuggable="true"` in the main manifest, or `debuggable true` in the release build type. |
| `android-cleartext-traffic` | medium | `usesCleartextTraffic="true"`, or `cleartextTrafficPermitted="true"` for non-local domains. `debug-overrides` and `src/debug` are ignored. |
| `meta-placeholder` | medium | `TODO`, `FIXME`, `lorem ipsum`, `example.com`, `your-app-here` and similar in `app.json`, `eas.json`, `Info.plist`, `strings.xml` and `fastlane/metadata`. Comments and tests are skipped. |
| `meta-default-id` | high | Template ids left in place: `com.example.*`, `org.reactjs.native.example.*`, `com.yourcompany.*`. |
| `meta-secret` | critical / medium | AWS access keys, Stripe live secret keys, GitHub and Slack tokens, private key blocks (critical); Google API keys in code (medium). Reports are redacted. |
| `meta-localhost-url` | medium | `http://localhost`, `127.0.0.1`, `10.0.2.2` URLs in production code. Lines under `__DEV__`, `NODE_ENV`, `BuildConfig.DEBUG` or `#if DEBUG` are skipped. |
| `meta-version` | medium / low | Missing `expo.version`, `CFBundleShortVersionString`, `CFBundleVersion`, Gradle `versionCode` or `versionName` (medium); missing Expo build numbers without EAS auto-increment (low). |

Rules that cannot be decided statically are left out on purpose: a quiet tool gets read, a noisy one gets muted.

## Example output

```text
StorePreflight 1.0.0 · platform: all · 23 ms

CRITICAL android-debuggable  android/app/src/main/AndroidManifest.xml:3
  AndroidManifest.xml sets debuggable=true. Google Play rejects debuggable uploads and it exposes the app to inspection.
  Fix: Remove the flag or limit it to the debug build type.

CRITICAL meta-secret  src/api.ts:1
  Hard-coded AWS access key (AKIA… (20 chars)) ships inside the app binary and can be extracted by anyone.
  Fix: Revoke the credential, move it to a server, and rotate it.

HIGH     android-target-sdk  android/app/build.gradle:4
  targetSdkVersion 34 is below the Google Play minimum of 35. Updates targeting older API levels cannot be published.
  Fix: Set targetSdkVersion to 35 or higher.

HIGH     ios-privacy-manifest-missing  ios/Shop/Store.swift:1
  Uses required-reason APIs (UserDefaults) but no PrivacyInfo.xcprivacy exists. App Store Connect rejects uploads that lack declared reasons (ITMS-91053).
  Fix: Add PrivacyInfo.xcprivacy with NSPrivacyAccessedAPITypes listing each category and an approved reason code.

8 issue(s): 2 critical, 5 high, 1 medium, 0 low
FAILED (fail-on: high)
```

## Local CLI

No install needed:

```bash
npx --yes github:LeeJaeHyuck/store-preflight-action            # scan the current folder
npx --yes github:LeeJaeHyuck/store-preflight-action ./my-app --platform ios --fail-on critical
```

| Option | Description |
| --- | --- |
| `[path]` | Project folder (default: current directory). |
| `--platform all\|ios\|android` | Limit the rules to one store. |
| `--fail-on none\|critical\|high\|medium` | Gate severity (default `high`). |
| `--json` | Machine-readable output. |
| `--ignore <rule-or-glob>` | Skip a rule id or path glob. Repeat or comma-separate. |

Exit codes: `0` passed, `1` gate failed, `2` usage or runtime error. The CLI only reads files.

## FAQ

**Does it send my code anywhere?** No. It makes no network requests when run as a CLI. The Action only calls the GitHub API to post the PR comment, and only when `comment` is enabled.

**Why is my Expo `app.config.js` not fully understood?** Dynamic configs are never executed (that would not be deterministic or safe). Static `app.json` is parsed fully; `app.config.js/ts` is checked for placeholder strings and default bundle ids only, and version checks are skipped when one exists.

**Can I silence a rule?** Yes: `ignore: meta-localhost-url` or `ignore: "android/app/src/legacy/**"` (Action), `--ignore` (CLI).

**What does the minimum `targetSdkVersion` track?** Google Play's current requirement for app updates, 35 at the time of writing. Google raises it yearly; the constant lives in `src/constants.js`.

**Will it replace App Review?** No. It removes the cheap, mechanical rejections so reviewers only see real questions.

**Fork PRs fail to comment.** GitHub gives fork PRs a read-only token. The action warns, still writes annotations and the job summary, and still enforces `fail-on`.

## Development

```bash
npm ci
npm run check   # typecheck, tests, bundle dist/
```

`dist/` is committed because GitHub Actions runs it directly; CI fails if it is out of date. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
