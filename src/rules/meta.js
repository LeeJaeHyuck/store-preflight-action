import { dynamicExpoConfigs, infoPlists, loadExpo } from '../config-files.js';
import { isDebugOnly, isTestPath } from '../fs-scan.js';
import { finding, lineAt, lineOf, redact, stripCComments, stripXmlComments, tryJson, walkStrings } from '../util.js';

// ---------- placeholders ----------

const MARKERS = /\b(?:TODO|FIXME|TBD)\b/;
const PLACEHOLDER_WORDS =
  /lorem ipsum|\bexample\.(?:com|org|net)\b|\byour[-_ ]?app[-_ ]?(?:name[-_ ]?)?here\b|\byour[-_]app\b|\bchange[-_ ]?me\b|\breplace[-_ ]?me\b|\bYOUR_[A-Z0-9_]+_HERE\b|<your[^>]*>/i;

function placeholderIn(value) {
  return MARKERS.exec(value)?.[0] ?? PLACEHOLDER_WORDS.exec(value)?.[0] ?? null;
}

function placeholders(ctx) {
  const out = [];
  const seen = new Set();
  const add = (file, line, where, term) => {
    const key = `${file}:${line}:${term}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(
      finding(
        'meta-placeholder',
        'medium',
        'all',
        file,
        line,
        `${where} still contains placeholder text "${term}". Reviewers reject apps with unfinished metadata (guideline 2.3).`,
        'Replace it with the real value before submitting.',
      ),
    );
  };

  const jsonFiles = ctx.files.filter((f) => /(^|\/)(app\.json|app\.config\.json|eas\.json|store\.config\.json)$/.test(f) && !isTestPath(f));
  for (const file of jsonFiles) {
    const text = ctx.read(file);
    const json = tryJson(text);
    if (!json) continue;
    for (const [keyPath, value] of walkStrings(json)) {
      if (keyPath.endsWith('$schema')) continue;
      const term = placeholderIn(value);
      if (term) add(file, lineOf(text, JSON.stringify(value)) || lineOf(text, value), keyPath, term);
    }
  }

  for (const file of dynamicExpoConfigs(ctx)) {
    const text = stripCComments(ctx.read(file));
    for (const m of text.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
      const term = placeholderIn(m[2]);
      if (term) add(file, lineAt(text, m.index), 'A string in the config', term);
    }
  }

  for (const { file, entries } of infoPlists(ctx)) {
    for (const e of entries) {
      if (e.kind !== 'string' || /UsageDescription$/.test(e.key)) continue; // covered by ios-permission-text
      const term = placeholderIn(e.value);
      if (term) add(file, e.line, e.key, term);
    }
  }

  for (const file of ctx.files) {
    if (/(^|\/)fastlane\/metadata\/.+\.txt$/.test(file) && !isTestPath(file)) {
      const text = ctx.read(file);
      const term = placeholderIn(text);
      if (term) add(file, lineAt(text, text.search(MARKERS.test(text) ? MARKERS : PLACEHOLDER_WORDS)), 'Store listing text', term);
    } else if (/(^|\/)res\/values[^/]*\/strings\.xml$/.test(file) && !isTestPath(file) && !isDebugOnly(file)) {
      const text = stripXmlComments(ctx.read(file));
      for (const m of text.matchAll(/<string\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g)) {
        const term = placeholderIn(m[2]);
        if (term) add(file, lineAt(text, m.index), `String resource ${m[1]}`, term);
      }
    }
  }
  return out;
}

// ---------- default bundle ids ----------

const DEFAULT_ID = /^(?:com\.example(?:\.|$)|org\.reactjs\.native\.example(?:\.|$)|com\.(?:yourcompany|mycompany|yourname)(?:\.|$))/i;

function defaultIds(ctx) {
  const out = [];
  const seen = new Set();
  const add = (platform, file, line, id) => {
    if (!DEFAULT_ID.test(id) || seen.has(`${platform}:${id}`)) return;
    seen.add(`${platform}:${id}`);
    out.push(
      finding(
        'meta-default-id',
        'high',
        platform,
        file,
        line,
        `${platform === 'ios' ? 'Bundle identifier' : 'Application id'} "${id}" is a template default, not an id you own.${platform === 'android' && /^com\.example/i.test(id) ? ' Google Play rejects com.example package names.' : ''}`,
        'Use a reverse-domain id you own, e.g. com.yourcompany.appname, before the first release (it cannot change later).',
      ),
    );
  };

  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (typeof cfg.ios?.bundleIdentifier === 'string') add('ios', file, lineOf(text, '"bundleIdentifier"'), cfg.ios.bundleIdentifier);
    if (typeof cfg.android?.package === 'string') add('android', file, lineOf(text, '"package"'), cfg.android.package);
  }
  for (const file of dynamicExpoConfigs(ctx)) {
    const text = stripCComments(ctx.read(file));
    for (const m of text.matchAll(/\bbundleIdentifier\s*:\s*['"`]([^'"`]+)['"`]/g)) add('ios', file, lineAt(text, m.index), m[1]);
    for (const m of text.matchAll(/\bpackage\s*:\s*['"`]([^'"`]+)['"`]/g)) add('android', file, lineAt(text, m.index), m[1]);
  }
  for (const file of ctx.files) {
    if (isTestPath(file)) continue;
    if (file.endsWith('.pbxproj')) {
      const text = ctx.read(file);
      for (const m of text.matchAll(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([^";\n]+?)"?\s*;/g)) add('ios', file, lineAt(text, m.index), m[1]);
    } else if (/(^|\/)build\.gradle(\.kts)?$/.test(file)) {
      const text = stripCComments(ctx.read(file));
      for (const m of text.matchAll(/\bapplicationId\s*(?:=\s*)?["']([^"']+)["']/g)) add('android', file, lineAt(text, m.index), m[1]);
    }
  }
  for (const { file, entries } of infoPlists(ctx)) {
    const e = entries.find((x) => x.key === 'CFBundleIdentifier' && x.kind === 'string');
    if (e) add('ios', file, e.line, e.value);
  }
  return out;
}

// ---------- secrets ----------

const SECRET_PATTERNS = [
  { name: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, severity: 'critical' },
  { name: 'Stripe live secret key', re: /\b[sr]k_live_[0-9A-Za-z]{20,}\b/g, severity: 'critical' },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g, severity: 'critical' },
  { name: 'Slack token', re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, severity: 'critical' },
  { name: 'private key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/g, severity: 'critical', raw: true },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, severity: 'medium', codeOnly: true },
];
const SECRET_EXT = /\.(?:js|jsx|ts|tsx|mjs|cjs|java|kt|swift|m|mm|h|gradle|kts|json|plist|xml|properties|txt)$/;
const CODE_EXT = /\.(?:js|jsx|ts|tsx|mjs|cjs|java|kt|swift|m|mm|gradle|kts)$/;
const SKIP_SECRET_FILE = /(^|\/)(?:package-lock\.json|yarn\.lock|google-services\.json|GoogleService-Info\.plist)$|\.min\.js$/;

function secrets(ctx) {
  const out = [];
  for (const file of ctx.files) {
    if (!SECRET_EXT.test(file) || SKIP_SECRET_FILE.test(file) || isTestPath(file)) continue;
    const text = ctx.read(file);
    if (!text) continue;
    for (const p of SECRET_PATTERNS) {
      if (p.codeOnly && !CODE_EXT.test(file)) continue;
      for (const m of text.matchAll(p.re)) {
        if (/EXAMPLE/.test(m[0])) continue; // documented sample keys
        const shown = p.raw ? 'BEGIN PRIVATE KEY block' : redact(m[0]);
        out.push(
          finding(
            'meta-secret',
            p.severity,
            'all',
            file,
            lineAt(text, m.index),
            p.severity === 'critical'
              ? `Hard-coded ${p.name} (${shown}) ships inside the app binary and can be extracted by anyone.`
              : `Hard-coded ${p.name} (${shown}). Fine only if it is restricted to your app id and APIs.`,
            p.severity === 'critical' ? 'Revoke the credential, move it to a server, and rotate it.' : 'Restrict the key in the Google Cloud console, or load it from build config.',
          ),
        );
      }
    }
  }
  return out;
}

// ---------- localhost URLs ----------

const LOCAL_URL = /\b(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.0\.2\.2|\[::1\])(?::\d+)?/g;
const DEV_GUARD = /__DEV__|NODE_ENV|BuildConfig\.DEBUG|#if\s+DEBUG|#ifdef\s+DEBUG|\bDEBUG\b|\bisDev(?:elopment)?\b/;
const LOCALHOST_EXT = /\.(?:js|jsx|ts|tsx|mjs|cjs|java|kt|swift|m|mm)$/;
const SKIP_LOCALHOST_FILE = /(^|\/)(?:[\w.-]*\.config\.[cm]?[jt]s|metro\.config\.js|babel\.config\.js|scripts)(\/|$)/;

function localhostUrls(ctx) {
  const out = [];
  for (const file of ctx.files) {
    if (!LOCALHOST_EXT.test(file) || isTestPath(file) || isDebugOnly(file) || SKIP_LOCALHOST_FILE.test(file)) continue;
    const text = ctx.read(file);
    if (/\bcreateServer\(|\.listen\(/.test(text)) continue; // Node/server code, not shipped in the app
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      LOCAL_URL.lastIndex = 0;
      const m = LOCAL_URL.exec(line);
      if (!m || /^\s*(?:\/\/|\/?\*|#)/.test(line)) continue;
      if (lines.slice(Math.max(0, i - 5), i + 1).some((l) => DEV_GUARD.test(l))) continue;
      out.push(
        finding(
          'meta-localhost-url',
          'medium',
          'all',
          file,
          i + 1,
          `${m[0]} points at the developer machine. The released app will fail to reach its backend on a reviewer's device (guideline 2.1).`,
          'Use the production URL, or guard this branch with __DEV__ / BuildConfig.DEBUG / #if DEBUG.',
        ),
      );
    }
  }
  return out;
}

// ---------- versions ----------

/** The module applies the Android application plugin (a root-level `apply false` declaration does not count). */
function isApplicationModule(text) {
  return text.split('\n').some((l) => /com\.android\.application|libs\.plugins\.android\.application/.test(l) && !/apply\s+false/.test(l));
}

function versions(ctx) {
  const out = [];
  const hasDynamic = dynamicExpoConfigs(ctx).length > 0;
  const hasNative = ctx.files.some((f) => f.endsWith('.xcodeproj/project.pbxproj') || /(^|\/)build\.gradle(\.kts)?$/.test(f));
  const eas = ctx.files.filter((f) => /(^|\/)eas\.json$/.test(f)).map((f) => ctx.read(f));
  const autoVersion = eas.some((t) => /"autoIncrement"|"appVersionSource"\s*:\s*"remote"/.test(t));

  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (!hasDynamic && !cfg.version) {
      out.push(finding('meta-version', 'medium', 'all', file, 1, 'expo.version is missing. Both stores require a user-visible version string.', 'Add "version": "1.0.0" to app.json.'));
    }
    if (hasDynamic || hasNative || autoVersion) continue;
    if (!cfg.ios?.buildNumber) out.push(finding('meta-version', 'low', 'ios', file, lineOf(text, '"ios"'), 'expo.ios.buildNumber is missing and EAS auto-increment is not configured.', 'Set ios.buildNumber, or enable "autoIncrement" in eas.json.'));
    if (!cfg.android?.versionCode) out.push(finding('meta-version', 'low', 'android', file, lineOf(text, '"android"'), 'expo.android.versionCode is missing and EAS auto-increment is not configured.', 'Set android.versionCode, or enable "autoIncrement" in eas.json.'));
  }

  for (const { file, text, entries } of infoPlists(ctx)) {
    if (!/<key>\s*CFBundle(?:PackageType|Identifier)\s*<\/key>/.test(text)) continue;
    for (const key of ['CFBundleShortVersionString', 'CFBundleVersion']) {
      const e = entries.find((x) => x.key === key);
      if (!e || (e.kind === 'string' && e.value.trim() === '')) {
        out.push(finding('meta-version', 'medium', 'ios', file, e?.line ?? 1, `${key} is ${e ? 'empty' : 'missing'} in Info.plist. App Store Connect requires it.`, `Set ${key} (a build setting such as $(MARKETING_VERSION) is fine).`));
      }
    }
  }

  for (const file of ctx.files) {
    if (!/(^|\/)build\.gradle(\.kts)?$/.test(file) || isTestPath(file)) continue;
    const text = stripCComments(ctx.read(file));
    if (!isApplicationModule(text)) continue;
    for (const key of ['versionCode', 'versionName']) {
      if (!new RegExp(`\\b${key}\\b`).test(text)) {
        out.push(finding('meta-version', 'medium', 'android', file, 1, `${key} is not set in this application module. Google Play requires a unique, increasing versionCode and a versionName.`, `Set ${key} in defaultConfig.`));
      }
    }
  }
  return out;
}

export function checkMeta(ctx) {
  return [...placeholders(ctx), ...defaultIds(ctx), ...secrets(ctx), ...localhostUrls(ctx), ...versions(ctx)];
}
