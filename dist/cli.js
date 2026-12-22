#!/usr/bin/env node

// src/cli.js
import fs2 from "node:fs";
import path2 from "node:path";
import { parseArgs } from "node:util";

// package.json
var package_default = {
  name: "store-preflight-action",
  version: "1.0.0",
  description: "Catch common App Store and Google Play rejection causes before you submit. Offline GitHub Action and CLI.",
  type: "module",
  bin: {
    "store-preflight": "dist/cli.js"
  },
  files: [
    "dist/cli.js",
    "README.md",
    "LICENSE"
  ],
  engines: {
    node: ">=20"
  },
  scripts: {
    typecheck: "tsc --noEmit",
    test: "node --test",
    build: "node scripts/build.mjs",
    check: "npm run typecheck && npm test && npm run build"
  },
  keywords: [
    "github-action",
    "app-store",
    "google-play",
    "expo",
    "react-native",
    "ios",
    "android"
  ],
  author: "LeeJaeHyuck",
  license: "MIT",
  repository: {
    type: "git",
    url: "git+https://github.com/LeeJaeHyuck/store-preflight-action.git"
  },
  homepage: "https://github.com/LeeJaeHyuck/store-preflight-action#readme",
  bugs: {
    url: "https://github.com/LeeJaeHyuck/store-preflight-action/issues"
  },
  devDependencies: {
    "@types/node": "^20.14.0",
    esbuild: "^0.25.0",
    typescript: "^5.6.0"
  }
};

// src/constants.js
var SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
var FAIL_ON = ["none", "critical", "high", "medium"];
var PLATFORMS = ["all", "ios", "android"];
var MIN_TARGET_SDK = 35;

// src/report.js
var COLOR = { critical: "\x1B[1;31m", high: "\x1B[31m", medium: "\x1B[33m", low: "\x1B[36m" };
var DIM = "\x1B[2m";
var RESET = "\x1B[0m";
var summaryLine = (c) => `${c.critical} critical, ${c.high} high, ${c.medium} medium, ${c.low} low`;
function formatText(result, { version, failOn, passed, color = false }) {
  const paint = (code, s) => color ? `${code}${s}${RESET}` : s;
  const lines = [`StorePreflight ${version} \xB7 platform: ${result.platform} \xB7 ${result.durationMs} ms`, ""];
  if (result.findings.length === 0) lines.push("No issues found.", "");
  for (const f of result.findings) {
    lines.push(`${paint(COLOR[f.severity], f.severity.toUpperCase().padEnd(8))} ${f.ruleId}  ${paint(DIM, `${f.file}:${f.line}`)}`);
    lines.push(`  ${f.message}`);
    if (f.fix) lines.push(`  Fix: ${f.fix}`);
    lines.push("");
  }
  lines.push(`${result.counts.total} issue(s): ${summaryLine(result.counts)}`);
  lines.push(passed ? "PASSED" : `FAILED (fail-on: ${failOn})`);
  return lines.join("\n");
}
function formatJson(result, { version, failOn, passed }) {
  return JSON.stringify({ version, platform: result.platform, failOn, passed, counts: result.counts, findings: result.findings }, null, 2);
}

// src/fs-scan.js
import fs from "node:fs";
import path from "node:path";
var IGNORE_DIRS = /* @__PURE__ */ new Set([
  "node_modules",
  ".git",
  "Pods",
  "build",
  "dist",
  ".gradle",
  "DerivedData",
  ".expo",
  ".next",
  "Carthage",
  ".idea",
  ".vscode",
  "coverage",
  ".cxx",
  ".yarn",
  "vendor",
  ".svn",
  ".hg",
  ".turbo",
  ".cache"
]);
var IGNORE_DIR_SUFFIX = /\.(xcassets|bundle|framework|xcframework|xcarchive|app|xcworkspace)$/;
var TEXT_EXT = /* @__PURE__ */ new Set([
  ".json",
  ".plist",
  ".xml",
  ".gradle",
  ".kts",
  ".properties",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".java",
  ".kt",
  ".swift",
  ".m",
  ".mm",
  ".h",
  ".txt",
  ".xcprivacy",
  ".pbxproj"
]);
var MAX_FILE_BYTES = 2 * 1024 * 1024;
var MAX_DEPTH = 15;
var MAX_FILES = 1e5;
var TEST_DIR = /^(__tests__|__mocks__|__fixtures__|tests?|e2e|fixtures?|examples?|docs?|\.storybook|storybook|androidTest|detox|cypress|mocks?)$|Tests?$/;
var TEST_FILE = /\.(test|spec|stories|mock|e2e)\.[cm]?[jt]sx?$|(^|\/)(jest\.(setup|config)|setupTests)\./;
var DEBUG_ONLY = /(^|\/)src\/(debug|\w*Debug)\//;
function isTestPath(rel) {
  const parts = rel.split("/");
  if (parts.slice(0, -1).some((p) => TEST_DIR.test(p))) return true;
  return TEST_FILE.test(rel);
}
function isDebugOnly(rel) {
  return DEBUG_ONLY.test(rel);
}
function walk(root) {
  const out = [];
  const stack = [["", 0]];
  while (stack.length && out.length < MAX_FILES) {
    const [rel, depth] = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !IGNORE_DIRS.has(e.name) && !IGNORE_DIR_SUFFIX.test(e.name)) stack.push([childRel, depth + 1]);
      } else if (e.isFile() && TEXT_EXT.has(path.extname(e.name).toLowerCase())) {
        out.push(childRel);
      }
    }
  }
  return out.sort();
}
function createContext(root) {
  const files = walk(root);
  const cache = /* @__PURE__ */ new Map();
  const memos = /* @__PURE__ */ new Map();
  return {
    root,
    files,
    /** @param {string} rel */
    read(rel) {
      if (!cache.has(rel)) {
        let text = "";
        try {
          const abs = path.join(root, rel);
          if (fs.statSync(abs).size <= MAX_FILE_BYTES) text = fs.readFileSync(abs, "utf8").replace(/^﻿/, "");
        } catch {
        }
        cache.set(rel, text);
      }
      return cache.get(rel);
    },
    /** Compute once per context. */
    memo(key, fn) {
      if (!memos.has(key)) memos.set(key, fn());
      return memos.get(key);
    }
  };
}

// src/util.js
function finding(ruleId, severity, platform, file, line, message, fix) {
  return { ruleId, severity, platform, file, line: line || 1, message, fix };
}
function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}
function lineOf(text, needle) {
  const i = text.indexOf(needle);
  return i < 0 ? 1 : lineAt(text, i);
}
var blank = (s) => s.replace(/[^\n]/g, " ");
function stripXmlComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, blank);
}
function stripCComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:"'\\])\/\/.*$/gm, (m, p) => p + blank(m.slice(p.length)));
}
function* walkStrings(value, path3 = "") {
  if (typeof value === "string") yield [path3, value];
  else if (Array.isArray(value)) for (let i = 0; i < value.length; i++) yield* walkStrings(value[i], `${path3}[${i}]`);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) yield* walkStrings(v, path3 ? `${path3}.${k}` : k);
}
function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
var decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
function plistEntries(text) {
  const clean = stripXmlComments(text);
  const re = /<key>\s*([^<]+?)\s*<\/key>\s*(?:<string>([\s\S]*?)<\/string>|<string\s*\/>|<(true|false)\s*\/>)/g;
  const out = [];
  for (let m; m = re.exec(clean); ) {
    out.push({
      key: decode(m[1]),
      kind: m[3] ? m[3] : "string",
      value: m[3] ? m[3] : decode(m[2] ?? ""),
      line: lineAt(clean, m.index)
    });
  }
  return out;
}
function redact(secret) {
  return `${secret.slice(0, 4)}\u2026 (${secret.length} chars)`;
}
function globToRegExp(glob) {
  const g = glob.replace(/\\/g, "/").replace(/^\.\//, "");
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        i++;
        if (g[i + 1] === "/") i++;
        re += "(?:.*/)?";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

// src/config-files.js
function loadExpo(ctx) {
  return ctx.memo("expo", () => {
    const out = [];
    for (const file of ctx.files) {
      if (!/(^|\/)app(\.config)?\.json$/.test(file) || isTestPath(file)) continue;
      const text = ctx.read(file);
      const json = tryJson(text);
      if (!json || typeof json !== "object") continue;
      const cfg = json.expo && typeof json.expo === "object" ? json.expo : file.endsWith("app.config.json") ? json : null;
      if (cfg) out.push({ file, text, cfg });
    }
    return out;
  });
}
function dynamicExpoConfigs(ctx) {
  return ctx.files.filter((f) => /(^|\/)app\.config\.[cm]?[jt]s$/.test(f) && !isTestPath(f));
}
function infoPlists(ctx) {
  return ctx.memo(
    "plists",
    () => ctx.files.filter((f) => /(^|\/)Info\.plist$/.test(f) && !isTestPath(f)).map((file) => {
      const text = ctx.read(file);
      return { file, text, entries: plistEntries(text) };
    })
  );
}
function pluginOptions(cfg, name) {
  for (const p of cfg?.plugins ?? []) if (Array.isArray(p) && p[0] === name && p[1] && typeof p[1] === "object") return p[1];
  return null;
}

// src/rules/android.js
var SMS_CALL = "Google Play only allows SMS and Call Log permissions for apps that are the default SMS or phone handler.";
var RISKY_PERMISSIONS = {
  READ_SMS: SMS_CALL,
  SEND_SMS: SMS_CALL,
  RECEIVE_SMS: SMS_CALL,
  RECEIVE_MMS: SMS_CALL,
  RECEIVE_WAP_PUSH: SMS_CALL,
  READ_CALL_LOG: SMS_CALL,
  WRITE_CALL_LOG: SMS_CALL,
  PROCESS_OUTGOING_CALLS: SMS_CALL,
  QUERY_ALL_PACKAGES: "Play requires a Permissions Declaration Form and approval for broad package visibility.",
  MANAGE_EXTERNAL_STORAGE: "All files access is only approved for a short list of core use cases (Permissions Declaration Form).",
  ACCESS_BACKGROUND_LOCATION: "Background location needs a Permissions Declaration Form, a prominent disclosure and a demo video.",
  REQUEST_INSTALL_PACKAGES: "Installing other apps requires a Permissions Declaration Form."
};
var shortName = (p) => p.replace(/^android\.permission\./, "");
function manifests(ctx) {
  return ctx.files.filter((f) => /(^|\/)AndroidManifest\.xml$/.test(f) && !isTestPath(f) && !isDebugOnly(f));
}
function gradleFiles(ctx) {
  return ctx.files.filter((f) => /(^|\/)build\.gradle(\.kts)?$/.test(f) && !isTestPath(f));
}
function riskyPermissions(ctx) {
  const out = [];
  const make = (file, line, name) => finding(
    "android-risky-permission",
    "high",
    "android",
    file,
    line,
    `${name} is declared. ${RISKY_PERMISSIONS[name]}`,
    "Remove the permission, or complete the Play Console declaration before publishing."
  );
  for (const file of manifests(ctx)) {
    const text = stripXmlComments(ctx.read(file));
    for (const m of text.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*>/g)) {
      const name = /android:name\s*=\s*"([^"]+)"/.exec(m[0])?.[1];
      if (!name || /tools:node\s*=\s*"remove"/.test(m[0])) continue;
      const short = shortName(name);
      if (name.startsWith("android.permission.") && RISKY_PERMISSIONS[short]) out.push(make(file, lineAt(text, m.index), short));
    }
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    const blocked = new Set((cfg.android?.blockedPermissions ?? []).map(shortName));
    for (const p of cfg.android?.permissions ?? []) {
      if (typeof p !== "string") continue;
      const short = shortName(p);
      if (RISKY_PERMISSIONS[short] && !blocked.has(short)) out.push(make(file, lineOf(text, `"${p}"`), short));
    }
  }
  return out;
}
function releaseBlock(text) {
  const bt = /\bbuildTypes\s*\{/.exec(text);
  if (!bt) return null;
  const bodyStart = bt.index + bt[0].length - 1;
  const body = braceBlock(text, bodyStart);
  const rel = /\b(?:release|getByName\(\s*["']release["']\s*\))\s*\{/.exec(body);
  if (!rel) return null;
  const start = bodyStart + rel.index + rel[0].length - 1;
  return { text: braceBlock(text, start), offset: start };
}
function braceBlock(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}
function debuggable(ctx) {
  const out = [];
  const make = (file, line, where) => finding(
    "android-debuggable",
    "critical",
    "android",
    file,
    line,
    `${where} sets debuggable=true. Google Play rejects debuggable uploads and it exposes the app to inspection.`,
    "Remove the flag or limit it to the debug build type."
  );
  for (const file of manifests(ctx)) {
    const text = stripXmlComments(ctx.read(file));
    const m = /<application\b[^>]*?android:debuggable\s*=\s*"true"/.exec(text);
    if (m) out.push(make(file, lineAt(text, m.index + m[0].lastIndexOf("android:debuggable")), "AndroidManifest.xml"));
  }
  for (const file of gradleFiles(ctx)) {
    const text = stripCComments(ctx.read(file));
    const rel = releaseBlock(text);
    const m = rel && /\b(?:is)?[dD]ebuggable\s*(?:=\s*)?true\b/.exec(rel.text);
    if (m) out.push(make(file, lineAt(text, rel.offset + m.index), "The release build type"));
  }
  return out;
}
var LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|10\.0\.2\.2|\[?::1\]?)$/;
function cleartext(ctx) {
  const out = [];
  const make = (file, line, what) => finding(
    "android-cleartext-traffic",
    "medium",
    "android",
    file,
    line,
    `${what} allows unencrypted HTTP traffic in a production build.`,
    "Serve the API over HTTPS, or scope cleartext to the specific domains that need it."
  );
  for (const file of manifests(ctx)) {
    const text = stripXmlComments(ctx.read(file));
    const m = /android:usesCleartextTraffic\s*=\s*"true"/.exec(text);
    if (m) out.push(make(file, lineAt(text, m.index), 'android:usesCleartextTraffic="true"'));
  }
  for (const file of ctx.files) {
    if (!/\.xml$/.test(file) || !/(^|\/)res\/xml[^/]*\//.test(file) || isTestPath(file) || isDebugOnly(file)) continue;
    const raw = ctx.read(file);
    if (!raw.includes("<network-security-config")) continue;
    const text = stripXmlComments(raw).replace(/<debug-overrides[\s\S]*?<\/debug-overrides>/g, (s) => s.replace(/[^\n]/g, " "));
    for (const m of text.matchAll(/<base-config\b([^>]*)>/g)) {
      if (/cleartextTrafficPermitted\s*=\s*"true"/.test(m[1])) out.push(make(file, lineAt(text, m.index), "cleartextTrafficPermitted in <base-config>"));
    }
    for (const m of text.matchAll(/<domain-config\b([^>]*)>([\s\S]*?)<\/domain-config>/g)) {
      if (!/cleartextTrafficPermitted\s*=\s*"true"/.test(m[1])) continue;
      const domains = [...m[2].matchAll(/<domain\b[^>]*>\s*([^<\s]+)\s*<\/domain>/g)].map((d) => d[1]);
      if (domains.length > 0 && domains.every((d) => LOCAL_HOST.test(d))) continue;
      out.push(make(file, lineAt(text, m.index), "cleartextTrafficPermitted in <domain-config>"));
    }
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (pluginOptions(cfg, "expo-build-properties")?.android?.usesCleartextTraffic === true) out.push(make(file, lineOf(text, '"usesCleartextTraffic"'), "expo-build-properties usesCleartextTraffic"));
  }
  return out;
}
function expoMajor(ctx) {
  for (const f of ctx.files) {
    if (!/(^|\/)package\.json$/.test(f) || isTestPath(f)) continue;
    const pkg = tryJson(ctx.read(f));
    const spec = pkg?.dependencies?.expo;
    const major = typeof spec === "string" ? /(\d+)/.exec(spec)?.[1] : null;
    if (major) return { file: f, major: Number(major), line: lineOf(ctx.read(f), '"expo"') };
  }
  return null;
}
function targetSdk(ctx) {
  const make = (file, line, value, hint) => finding(
    "android-target-sdk",
    "high",
    "android",
    file,
    line,
    `targetSdkVersion ${value} is below the Google Play minimum of ${MIN_TARGET_SDK}${hint ?? ""}. Updates targeting older API levels cannot be published.`,
    `Set targetSdkVersion to ${MIN_TARGET_SDK} or higher.`
  );
  const out = [];
  const literals = [];
  const defaults = [];
  let property = null;
  for (const file of gradleFiles(ctx)) {
    const text = stripCComments(ctx.read(file));
    for (const m of text.matchAll(/\btarget(?:Sdk(?:Version)?)\s*(?:=\s*)?(\d+)\b/g)) literals.push({ file, line: lineAt(text, m.index), value: Number(m[1]) });
    for (const m of text.matchAll(/\btargetSdkVersion\s*=\s*Integer\.parseInt\([^)]*?\?:\s*['"](\d+)['"]/g)) defaults.push({ file, line: lineAt(text, m.index), value: Number(m[1]) });
  }
  for (const file of ctx.files) {
    if (!/(^|\/)gradle\.properties$/.test(file)) continue;
    const text = ctx.read(file);
    const m = /^\s*android\.targetSdkVersion\s*=\s*(\d+)/m.exec(text);
    if (m) property = { file, line: lineAt(text, m.index), value: Number(m[1]) };
  }
  const native = [...literals, ...property ? [property] : defaults];
  for (const t of native) if (t.value < MIN_TARGET_SDK) out.push(make(t.file, t.line, t.value));
  if (native.length > 0) return out;
  for (const { file, text, cfg } of loadExpo(ctx)) {
    const v = pluginOptions(cfg, "expo-build-properties")?.android?.targetSdkVersion;
    if (typeof v === "number") {
      if (v < MIN_TARGET_SDK) out.push(make(file, lineOf(text, '"targetSdkVersion"'), v));
      return out;
    }
  }
  const expo = expoMajor(ctx);
  if (expo && expo.major <= 52) {
    out.push(make(expo.file, expo.line, 34, ` (Expo SDK ${expo.major} builds target API 34 or lower)`));
    out[0].fix = `Upgrade to Expo SDK 53+, or set android.targetSdkVersion to ${MIN_TARGET_SDK} with expo-build-properties.`;
  }
  return out;
}
function checkAndroid(ctx) {
  return [...riskyPermissions(ctx), ...targetSdk(ctx), ...debuggable(ctx), ...cleartext(ctx)];
}

// src/rules/ios.js
var NATIVE_SOURCE = /\.(m|mm|swift|h)$/;
var REQUIRED_REASON_APIS = [
  { category: "NSPrivacyAccessedAPICategoryUserDefaults", label: "UserDefaults", re: /\b(?:NSUserDefaults|UserDefaults)\b/ },
  {
    category: "NSPrivacyAccessedAPICategoryFileTimestamp",
    label: "file timestamp",
    re: /\b(?:NSFileCreationDate|NSFileModificationDate|NSURLContentModificationDateKey|NSURLCreationDateKey|NSURLContentAccessDateKey|contentModificationDateKey|creationDateKey|contentAccessDateKey|fileModificationDate|fileCreationDate|getattrlist|getattrlistbulk)\b|(?<![\w.])[fl]?stat\s*\([^)\n]*&\w/
  },
  {
    category: "NSPrivacyAccessedAPICategorySystemBootTime",
    label: "system boot time",
    re: /\b(?:systemUptime|mach_absolute_time|mach_continuous_time|clock_gettime_nsec_np|KERN_BOOTTIME)\b|kern\.boottime/
  },
  {
    category: "NSPrivacyAccessedAPICategoryDiskSpace",
    label: "disk space",
    re: /\b(?:NSFileSystemFreeSize|NSFileSystemSize|NSURLVolumeAvailableCapacityKey|NSURLVolumeAvailableCapacityForImportantUsageKey|NSURLVolumeAvailableCapacityForOpportunisticUsageKey|NSURLVolumeTotalCapacityKey|volumeAvailableCapacityKey|volumeAvailableCapacityForImportantUsageKey|volumeAvailableCapacityForOpportunisticUsageKey|volumeTotalCapacityKey|systemFreeSize|statfs|fstatfs|statvfs|fstatvfs)\b/
  },
  { category: "NSPrivacyAccessedAPICategoryActiveKeyboards", label: "active keyboards", re: /\bactiveInputModes\b/ }
];
function iosRoots(ctx) {
  const roots = ctx.files.filter((f) => f.endsWith(".xcodeproj/project.pbxproj")).map((f) => f.split("/").slice(0, -2).join("/"));
  const unique = [...new Set(roots)].sort((a, b) => a.length - b.length);
  return unique.filter((r, i) => !unique.slice(0, i).some((p) => p === "" || r.startsWith(`${p}/`)));
}
function privacyManifest(ctx) {
  const expoDeclared = /* @__PURE__ */ new Set();
  for (const { cfg } of loadExpo(ctx)) {
    for (const t of cfg.ios?.privacyManifests?.NSPrivacyAccessedAPITypes ?? []) {
      if (t?.NSPrivacyAccessedAPIType) expoDeclared.add(t.NSPrivacyAccessedAPIType);
    }
  }
  const out = [];
  for (const root of iosRoots(ctx)) {
    const inRoot = (f) => root === "" || f.startsWith(`${root}/`);
    const manifests2 = ctx.files.filter((f) => f.endsWith(".xcprivacy") && inRoot(f) && !isTestPath(f));
    const declared = new Set(expoDeclared);
    for (const m of manifests2) for (const c of stripXmlComments(ctx.read(m)).match(/NSPrivacyAccessedAPICategory\w+/g) ?? []) declared.add(c);
    const used = /* @__PURE__ */ new Map();
    for (const f of ctx.files) {
      if (!NATIVE_SOURCE.test(f) || !inRoot(f) || isTestPath(f)) continue;
      const text = stripCComments(ctx.read(f));
      for (const api of REQUIRED_REASON_APIS) {
        if (used.has(api.category)) continue;
        const m = api.re.exec(text);
        if (m) used.set(api.category, { api, file: f, line: lineAt(text, m.index) });
      }
    }
    const undeclared = [...used.values()].filter((u) => !declared.has(u.api.category));
    if (undeclared.length === 0) continue;
    if (manifests2.length === 0) {
      const first = undeclared[0];
      out.push(
        finding(
          "ios-privacy-manifest-missing",
          "high",
          "ios",
          first.file,
          first.line,
          `Uses required-reason APIs (${undeclared.map((u) => u.api.label).join(", ")}) but no PrivacyInfo.xcprivacy exists. App Store Connect rejects uploads that lack declared reasons (ITMS-91053).`,
          "Add PrivacyInfo.xcprivacy with NSPrivacyAccessedAPITypes listing each category and an approved reason code."
        )
      );
    } else {
      for (const u of undeclared) {
        out.push(
          finding(
            "ios-privacy-api-undeclared",
            "high",
            "ios",
            u.file,
            u.line,
            `${u.api.label} API is used but ${u.api.category} is not declared in PrivacyInfo.xcprivacy.`,
            `Add ${u.api.category} with an approved reason to NSPrivacyAccessedAPITypes.`
          )
        );
      }
    }
  }
  return out;
}
var EMPTY_OR_PLACEHOLDER = /^\s*(?:|todo|tbd|fixme|xxx+|placeholder|description|text|test|permission|n\/?a|\.{3}|-|change ?me|replace ?me|your (?:description|text|message|reason) here)\s*[.!]?\s*$|lorem ipsum/i;
var MARKER_WORDS = /\b(?:TODO|FIXME|TBD)\b/;
var GENERIC_DEFAULT = /^\s*Allow \$\(PRODUCT_NAME\) to (?:access|use) (?:your|the) [\w ]+?\.?\s*$/;
function permissionIssue(value) {
  if (EMPTY_OR_PLACEHOLDER.test(value) || MARKER_WORDS.test(value)) return { severity: "high", what: value.trim() === "" ? "is empty" : `is a placeholder ("${value.trim().slice(0, 40)}")` };
  if (GENERIC_DEFAULT.test(value)) return { severity: "medium", what: `is the generic default text ("${value.trim()}")` };
  return null;
}
function permissionText(ctx) {
  const out = [];
  const report = (file, line, key, issue) => out.push(
    finding(
      "ios-permission-text",
      issue.severity,
      "ios",
      file,
      line,
      `${key} ${issue.what}. Apple rejects apps whose permission prompt does not explain why access is needed (guideline 5.1.1).`,
      "Write a specific, user-facing sentence describing what the feature does with this permission."
    )
  );
  for (const { file, entries } of infoPlists(ctx)) {
    for (const e of entries) {
      if (e.kind !== "string" || !/^NS\w+UsageDescription$/.test(e.key)) continue;
      const issue = permissionIssue(e.value);
      if (issue) report(file, e.line, e.key, issue);
    }
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    for (const [key, value] of Object.entries(cfg.ios?.infoPlist ?? {})) {
      if (typeof value !== "string" || !/^NS\w+UsageDescription$/.test(key)) continue;
      const issue = permissionIssue(value);
      if (issue) report(file, lineOf(text, `"${key}"`), key, issue);
    }
  }
  return out;
}
function appTransportSecurity(ctx) {
  const out = [];
  const make = (file, line) => finding(
    "ios-ats-arbitrary-loads",
    "medium",
    "ios",
    file,
    line,
    "NSAllowsArbitraryLoads is true, which disables App Transport Security for every domain. App Review asks for a justification.",
    "Remove it and list only the domains that need HTTP under NSExceptionDomains."
  );
  for (const { file, entries } of infoPlists(ctx)) {
    const e = entries.find((x) => x.key === "NSAllowsArbitraryLoads" && x.kind === "true");
    if (e) out.push(make(file, e.line));
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (cfg.ios?.infoPlist?.NSAppTransportSecurity?.NSAllowsArbitraryLoads === true) out.push(make(file, lineOf(text, '"NSAllowsArbitraryLoads"')));
  }
  return out;
}
function checkIos(ctx) {
  return [...privacyManifest(ctx), ...permissionText(ctx), ...appTransportSecurity(ctx)];
}

// src/rules/meta.js
var MARKERS = /\b(?:TODO|FIXME|TBD)\b/;
var PLACEHOLDER_WORDS = /lorem ipsum|\bexample\.(?:com|org|net)\b|\byour[-_ ]?app[-_ ]?(?:name[-_ ]?)?here\b|\byour[-_]app\b|\bchange[-_ ]?me\b|\breplace[-_ ]?me\b|\bYOUR_[A-Z0-9_]+_HERE\b|<your[^>]*>/i;
function placeholderIn(value) {
  return MARKERS.exec(value)?.[0] ?? PLACEHOLDER_WORDS.exec(value)?.[0] ?? null;
}
function placeholders(ctx) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (file, line, where, term) => {
    const key = `${file}:${line}:${term}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(
      finding(
        "meta-placeholder",
        "medium",
        "all",
        file,
        line,
        `${where} still contains placeholder text "${term}". Reviewers reject apps with unfinished metadata (guideline 2.3).`,
        "Replace it with the real value before submitting."
      )
    );
  };
  const jsonFiles = ctx.files.filter((f) => /(^|\/)(app\.json|app\.config\.json|eas\.json|store\.config\.json)$/.test(f) && !isTestPath(f));
  for (const file of jsonFiles) {
    const text = ctx.read(file);
    const json = tryJson(text);
    if (!json) continue;
    for (const [keyPath, value] of walkStrings(json)) {
      if (keyPath.endsWith("$schema")) continue;
      const term = placeholderIn(value);
      if (term) add(file, lineOf(text, JSON.stringify(value)) || lineOf(text, value), keyPath, term);
    }
  }
  for (const file of dynamicExpoConfigs(ctx)) {
    const text = stripCComments(ctx.read(file));
    for (const m of text.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
      const term = placeholderIn(m[2]);
      if (term) add(file, lineAt(text, m.index), "A string in the config", term);
    }
  }
  for (const { file, entries } of infoPlists(ctx)) {
    for (const e of entries) {
      if (e.kind !== "string" || /UsageDescription$/.test(e.key)) continue;
      const term = placeholderIn(e.value);
      if (term) add(file, e.line, e.key, term);
    }
  }
  for (const file of ctx.files) {
    if (/(^|\/)fastlane\/metadata\/.+\.txt$/.test(file) && !isTestPath(file)) {
      const text = ctx.read(file);
      const term = placeholderIn(text);
      if (term) add(file, lineAt(text, text.search(MARKERS.test(text) ? MARKERS : PLACEHOLDER_WORDS)), "Store listing text", term);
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
var DEFAULT_ID = /^(?:com\.example(?:\.|$)|org\.reactjs\.native\.example(?:\.|$)|com\.(?:yourcompany|mycompany|yourname)(?:\.|$))/i;
function defaultIds(ctx) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (platform, file, line, id) => {
    if (!DEFAULT_ID.test(id) || seen.has(`${platform}:${id}`)) return;
    seen.add(`${platform}:${id}`);
    out.push(
      finding(
        "meta-default-id",
        "high",
        platform,
        file,
        line,
        `${platform === "ios" ? "Bundle identifier" : "Application id"} "${id}" is a template default, not an id you own.${platform === "android" && /^com\.example/i.test(id) ? " Google Play rejects com.example package names." : ""}`,
        "Use a reverse-domain id you own, e.g. com.yourcompany.appname, before the first release (it cannot change later)."
      )
    );
  };
  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (typeof cfg.ios?.bundleIdentifier === "string") add("ios", file, lineOf(text, '"bundleIdentifier"'), cfg.ios.bundleIdentifier);
    if (typeof cfg.android?.package === "string") add("android", file, lineOf(text, '"package"'), cfg.android.package);
  }
  for (const file of dynamicExpoConfigs(ctx)) {
    const text = stripCComments(ctx.read(file));
    for (const m of text.matchAll(/\bbundleIdentifier\s*:\s*['"`]([^'"`]+)['"`]/g)) add("ios", file, lineAt(text, m.index), m[1]);
    for (const m of text.matchAll(/\bpackage\s*:\s*['"`]([^'"`]+)['"`]/g)) add("android", file, lineAt(text, m.index), m[1]);
  }
  for (const file of ctx.files) {
    if (isTestPath(file)) continue;
    if (file.endsWith(".pbxproj")) {
      const text = ctx.read(file);
      for (const m of text.matchAll(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([^";\n]+?)"?\s*;/g)) add("ios", file, lineAt(text, m.index), m[1]);
    } else if (/(^|\/)build\.gradle(\.kts)?$/.test(file)) {
      const text = stripCComments(ctx.read(file));
      for (const m of text.matchAll(/\bapplicationId\s*(?:=\s*)?["']([^"']+)["']/g)) add("android", file, lineAt(text, m.index), m[1]);
    }
  }
  for (const { file, entries } of infoPlists(ctx)) {
    const e = entries.find((x) => x.key === "CFBundleIdentifier" && x.kind === "string");
    if (e) add("ios", file, e.line, e.value);
  }
  return out;
}
var SECRET_PATTERNS = [
  { name: "AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, severity: "critical" },
  { name: "Stripe live secret key", re: /\b[sr]k_live_[0-9A-Za-z]{20,}\b/g, severity: "critical" },
  { name: "GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g, severity: "critical" },
  { name: "Slack token", re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, severity: "critical" },
  { name: "private key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/g, severity: "critical", raw: true },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g, severity: "medium", codeOnly: true }
];
var SECRET_EXT = /\.(?:js|jsx|ts|tsx|mjs|cjs|java|kt|swift|m|mm|h|gradle|kts|json|plist|xml|properties|txt)$/;
var CODE_EXT = /\.(?:js|jsx|ts|tsx|mjs|cjs|java|kt|swift|m|mm|gradle|kts)$/;
var SKIP_SECRET_FILE = /(^|\/)(?:package-lock\.json|yarn\.lock|google-services\.json|GoogleService-Info\.plist)$|\.min\.js$/;
function secrets(ctx) {
  const out = [];
  for (const file of ctx.files) {
    if (!SECRET_EXT.test(file) || SKIP_SECRET_FILE.test(file) || isTestPath(file)) continue;
    const text = ctx.read(file);
    if (!text) continue;
    for (const p of SECRET_PATTERNS) {
      if (p.codeOnly && !CODE_EXT.test(file)) continue;
      for (const m of text.matchAll(p.re)) {
        if (/EXAMPLE/.test(m[0])) continue;
        const shown = p.raw ? "BEGIN PRIVATE KEY block" : redact(m[0]);
        out.push(
          finding(
            "meta-secret",
            p.severity,
            "all",
            file,
            lineAt(text, m.index),
            p.severity === "critical" ? `Hard-coded ${p.name} (${shown}) ships inside the app binary and can be extracted by anyone.` : `Hard-coded ${p.name} (${shown}). Fine only if it is restricted to your app id and APIs.`,
            p.severity === "critical" ? "Revoke the credential, move it to a server, and rotate it." : "Restrict the key in the Google Cloud console, or load it from build config."
          )
        );
      }
    }
  }
  return out;
}
var LOCAL_URL = /\b(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.0\.2\.2|\[::1\])(?::\d+)?/g;
var DEV_GUARD = /__DEV__|NODE_ENV|BuildConfig\.DEBUG|#if\s+DEBUG|#ifdef\s+DEBUG|\bDEBUG\b|\bisDev(?:elopment)?\b/;
var LOCALHOST_EXT = /\.(?:js|jsx|ts|tsx|mjs|cjs|java|kt|swift|m|mm)$/;
var SKIP_LOCALHOST_FILE = /(^|\/)(?:[\w.-]*\.config\.[cm]?[jt]s|metro\.config\.js|babel\.config\.js|scripts)(\/|$)/;
function localhostUrls(ctx) {
  const out = [];
  for (const file of ctx.files) {
    if (!LOCALHOST_EXT.test(file) || isTestPath(file) || isDebugOnly(file) || SKIP_LOCALHOST_FILE.test(file)) continue;
    const text = ctx.read(file);
    if (/\bcreateServer\(|\.listen\(/.test(text)) continue;
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      LOCAL_URL.lastIndex = 0;
      const m = LOCAL_URL.exec(line);
      if (!m || /^\s*(?:\/\/|\/?\*|#)/.test(line)) continue;
      if (lines.slice(Math.max(0, i - 5), i + 1).some((l) => DEV_GUARD.test(l))) continue;
      out.push(
        finding(
          "meta-localhost-url",
          "medium",
          "all",
          file,
          i + 1,
          `${m[0]} points at the developer machine. The released app will fail to reach its backend on a reviewer's device (guideline 2.1).`,
          "Use the production URL, or guard this branch with __DEV__ / BuildConfig.DEBUG / #if DEBUG."
        )
      );
    }
  }
  return out;
}
function isApplicationModule(text) {
  return text.split("\n").some((l) => /com\.android\.application|libs\.plugins\.android\.application/.test(l) && !/apply\s+false/.test(l));
}
function versions(ctx) {
  const out = [];
  const hasDynamic = dynamicExpoConfigs(ctx).length > 0;
  const hasNative = ctx.files.some((f) => f.endsWith(".xcodeproj/project.pbxproj") || /(^|\/)build\.gradle(\.kts)?$/.test(f));
  const eas = ctx.files.filter((f) => /(^|\/)eas\.json$/.test(f)).map((f) => ctx.read(f));
  const autoVersion = eas.some((t) => /"autoIncrement"|"appVersionSource"\s*:\s*"remote"/.test(t));
  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (!hasDynamic && !cfg.version) {
      out.push(finding("meta-version", "medium", "all", file, 1, "expo.version is missing. Both stores require a user-visible version string.", 'Add "version": "1.0.0" to app.json.'));
    }
    if (hasDynamic || hasNative || autoVersion) continue;
    if (!cfg.ios?.buildNumber) out.push(finding("meta-version", "low", "ios", file, lineOf(text, '"ios"'), "expo.ios.buildNumber is missing and EAS auto-increment is not configured.", 'Set ios.buildNumber, or enable "autoIncrement" in eas.json.'));
    if (!cfg.android?.versionCode) out.push(finding("meta-version", "low", "android", file, lineOf(text, '"android"'), "expo.android.versionCode is missing and EAS auto-increment is not configured.", 'Set android.versionCode, or enable "autoIncrement" in eas.json.'));
  }
  for (const { file, text, entries } of infoPlists(ctx)) {
    if (!/<key>\s*CFBundle(?:PackageType|Identifier)\s*<\/key>/.test(text)) continue;
    for (const key of ["CFBundleShortVersionString", "CFBundleVersion"]) {
      const e = entries.find((x) => x.key === key);
      if (!e || e.kind === "string" && e.value.trim() === "") {
        out.push(finding("meta-version", "medium", "ios", file, e?.line ?? 1, `${key} is ${e ? "empty" : "missing"} in Info.plist. App Store Connect requires it.`, `Set ${key} (a build setting such as $(MARKETING_VERSION) is fine).`));
      }
    }
  }
  for (const file of ctx.files) {
    if (!/(^|\/)build\.gradle(\.kts)?$/.test(file) || isTestPath(file)) continue;
    const text = stripCComments(ctx.read(file));
    if (!isApplicationModule(text)) continue;
    for (const key of ["versionCode", "versionName"]) {
      if (!new RegExp(`\\b${key}\\b`).test(text)) {
        out.push(finding("meta-version", "medium", "android", file, 1, `${key} is not set in this application module. Google Play requires a unique, increasing versionCode and a versionName.`, `Set ${key} in defaultConfig.`));
      }
    }
  }
  return out;
}
function checkMeta(ctx) {
  return [...placeholders(ctx), ...defaultIds(ctx), ...secrets(ctx), ...localhostUrls(ctx), ...versions(ctx)];
}

// src/scan.js
function runScan({ root, platform = "all", ignore = [] }) {
  const started = Date.now();
  const ctx = createContext(root);
  const ignoreRules = new Set(ignore.filter((i) => !/[/*.]/.test(i)));
  const ignorePaths = ignore.filter((i) => /[/*.]/.test(i)).map(globToRegExp);
  const seen = /* @__PURE__ */ new Set();
  const findings = [...checkIos(ctx), ...checkAndroid(ctx), ...checkMeta(ctx)].filter((f) => platform === "all" || f.platform === "all" || f.platform === platform).filter((f) => !ignoreRules.has(f.ruleId) && !ignorePaths.some((re) => re.test(f.file))).filter((f) => {
    const key = `${f.ruleId}|${f.file}|${f.line}|${f.message}`;
    return seen.has(key) ? false : (seen.add(key), true);
  }).sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  return { root, platform, findings, counts: countFindings(findings), durationMs: Date.now() - started };
}
function countFindings(findings) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0, total: findings.length };
  for (const f of findings) counts[f.severity]++;
  return counts;
}
function passes(findings, failOn) {
  if (failOn === "none") return true;
  return !findings.some((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn]);
}

// src/cli.js
var HELP = `StorePreflight ${package_default.version}: catch App Store and Google Play rejection causes before you submit.

Usage: store-preflight [path] [options]

  path                 Project folder to scan (default: current directory)
  --platform <p>       all | ios | android (default: all)
  --fail-on <level>    none | critical | high | medium (default: high)
  --ignore <x>         Rule id or path glob to skip; repeat or comma-separate
  --json               Print machine-readable JSON
  -h, --help           Show this help
  -v, --version        Show the version

Exit codes: 0 passed, 1 gate failed, 2 usage or runtime error.`;
function main(argv, io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(`${s}
`));
  const err = io.stderr ?? ((s) => process.stderr.write(`${s}
`));
  const env = io.env ?? process.env;
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        platform: { type: "string", default: "all" },
        "fail-on": { type: "string", default: "high" },
        ignore: { type: "string", multiple: true, default: [] },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false }
      }
    });
  } catch (e) {
    err(`${e.message}

${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) return out(HELP), 0;
  if (values.version) return out(package_default.version), 0;
  const platform = (
    /** @type {'all'|'ios'|'android'} */
    values.platform
  );
  const failOn = (
    /** @type {'none'|'critical'|'high'|'medium'} */
    values["fail-on"]
  );
  if (!PLATFORMS.includes(platform)) return err(`Invalid --platform "${platform}". Use ${PLATFORMS.join(", ")}.`), 2;
  if (!FAIL_ON.includes(failOn)) return err(`Invalid --fail-on "${failOn}". Use ${FAIL_ON.join(", ")}.`), 2;
  if (positionals.length > 1) return err(`Expected one path, got ${positionals.length}.`), 2;
  const root = path2.resolve(io.cwd ?? process.cwd(), positionals[0] ?? ".");
  if (!fs2.existsSync(root) || !fs2.statSync(root).isDirectory()) return err(`Not a directory: ${root}`), 2;
  try {
    const ignore = values.ignore.flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
    const result = runScan({ root, platform, ignore });
    const passed = passes(result.findings, failOn);
    const info = { version: package_default.version, failOn, passed };
    if (values.json) out(formatJson(result, info));
    else out(formatText(result, { ...info, color: (io.isTTY ?? process.stdout.isTTY) && !env.NO_COLOR }));
    return passed ? 0 : 1;
  } catch (e) {
    err(`StorePreflight failed: ${e.message}`);
    return 2;
  }
}

// src/entry-cli.js
process.exitCode = main(process.argv.slice(2));
