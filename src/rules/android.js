import { loadExpo, pluginOptions } from '../config-files.js';
import { MIN_TARGET_SDK } from '../constants.js';
import { isDebugOnly, isTestPath } from '../fs-scan.js';
import { finding, lineAt, lineOf, stripCComments, stripXmlComments, tryJson } from '../util.js';

const SMS_CALL = 'Google Play only allows SMS and Call Log permissions for apps that are the default SMS or phone handler.';
const RISKY_PERMISSIONS = {
  READ_SMS: SMS_CALL,
  SEND_SMS: SMS_CALL,
  RECEIVE_SMS: SMS_CALL,
  RECEIVE_MMS: SMS_CALL,
  RECEIVE_WAP_PUSH: SMS_CALL,
  READ_CALL_LOG: SMS_CALL,
  WRITE_CALL_LOG: SMS_CALL,
  PROCESS_OUTGOING_CALLS: SMS_CALL,
  QUERY_ALL_PACKAGES: 'Play requires a Permissions Declaration Form and approval for broad package visibility.',
  MANAGE_EXTERNAL_STORAGE: 'All files access is only approved for a short list of core use cases (Permissions Declaration Form).',
  ACCESS_BACKGROUND_LOCATION: 'Background location needs a Permissions Declaration Form, a prominent disclosure and a demo video.',
  REQUEST_INSTALL_PACKAGES: 'Installing other apps requires a Permissions Declaration Form.',
};

const shortName = (p) => p.replace(/^android\.permission\./, '');

function manifests(ctx) {
  return ctx.files.filter((f) => /(^|\/)AndroidManifest\.xml$/.test(f) && !isTestPath(f) && !isDebugOnly(f));
}

function gradleFiles(ctx) {
  return ctx.files.filter((f) => /(^|\/)build\.gradle(\.kts)?$/.test(f) && !isTestPath(f));
}

function riskyPermissions(ctx) {
  const out = [];
  const make = (file, line, name) =>
    finding(
      'android-risky-permission',
      'high',
      'android',
      file,
      line,
      `${name} is declared. ${RISKY_PERMISSIONS[name]}`,
      'Remove the permission, or complete the Play Console declaration before publishing.',
    );

  for (const file of manifests(ctx)) {
    const text = stripXmlComments(ctx.read(file));
    for (const m of text.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*>/g)) {
      const name = /android:name\s*=\s*"([^"]+)"/.exec(m[0])?.[1];
      if (!name || /tools:node\s*=\s*"remove"/.test(m[0])) continue;
      const short = shortName(name);
      if (name.startsWith('android.permission.') && RISKY_PERMISSIONS[short]) out.push(make(file, lineAt(text, m.index), short));
    }
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    const blocked = new Set((cfg.android?.blockedPermissions ?? []).map(shortName));
    for (const p of cfg.android?.permissions ?? []) {
      if (typeof p !== 'string') continue;
      const short = shortName(p);
      if (RISKY_PERMISSIONS[short] && !blocked.has(short)) out.push(make(file, lineOf(text, `"${p}"`), short));
    }
  }
  return out;
}

/** Text of the `release { ... }` block inside `buildTypes`, plus its offset in `text`. */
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
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

function debuggable(ctx) {
  const out = [];
  const make = (file, line, where) =>
    finding(
      'android-debuggable',
      'critical',
      'android',
      file,
      line,
      `${where} sets debuggable=true. Google Play rejects debuggable uploads and it exposes the app to inspection.`,
      'Remove the flag or limit it to the debug build type.',
    );
  for (const file of manifests(ctx)) {
    const text = stripXmlComments(ctx.read(file));
    const m = /<application\b[^>]*?android:debuggable\s*=\s*"true"/.exec(text);
    if (m) out.push(make(file, lineAt(text, m.index + m[0].lastIndexOf('android:debuggable')), 'AndroidManifest.xml'));
  }
  for (const file of gradleFiles(ctx)) {
    const text = stripCComments(ctx.read(file));
    const rel = releaseBlock(text);
    const m = rel && /\b(?:is)?[dD]ebuggable\s*(?:=\s*)?true\b/.exec(rel.text);
    if (m) out.push(make(file, lineAt(text, rel.offset + m.index), 'The release build type'));
  }
  return out;
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|10\.0\.2\.2|\[?::1\]?)$/;

function cleartext(ctx) {
  const out = [];
  const make = (file, line, what) =>
    finding(
      'android-cleartext-traffic',
      'medium',
      'android',
      file,
      line,
      `${what} allows unencrypted HTTP traffic in a production build.`,
      'Serve the API over HTTPS, or scope cleartext to the specific domains that need it.',
    );
  for (const file of manifests(ctx)) {
    const text = stripXmlComments(ctx.read(file));
    const m = /android:usesCleartextTraffic\s*=\s*"true"/.exec(text);
    if (m) out.push(make(file, lineAt(text, m.index), 'android:usesCleartextTraffic="true"'));
  }
  for (const file of ctx.files) {
    if (!/\.xml$/.test(file) || !/(^|\/)res\/xml[^/]*\//.test(file) || isTestPath(file) || isDebugOnly(file)) continue;
    const raw = ctx.read(file);
    if (!raw.includes('<network-security-config')) continue;
    const text = stripXmlComments(raw).replace(/<debug-overrides[\s\S]*?<\/debug-overrides>/g, (s) => s.replace(/[^\n]/g, ' '));
    for (const m of text.matchAll(/<base-config\b([^>]*)>/g)) {
      if (/cleartextTrafficPermitted\s*=\s*"true"/.test(m[1])) out.push(make(file, lineAt(text, m.index), 'cleartextTrafficPermitted in <base-config>'));
    }
    for (const m of text.matchAll(/<domain-config\b([^>]*)>([\s\S]*?)<\/domain-config>/g)) {
      if (!/cleartextTrafficPermitted\s*=\s*"true"/.test(m[1])) continue;
      const domains = [...m[2].matchAll(/<domain\b[^>]*>\s*([^<\s]+)\s*<\/domain>/g)].map((d) => d[1]);
      if (domains.length > 0 && domains.every((d) => LOCAL_HOST.test(d))) continue;
      out.push(make(file, lineAt(text, m.index), 'cleartextTrafficPermitted in <domain-config>'));
    }
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (pluginOptions(cfg, 'expo-build-properties')?.android?.usesCleartextTraffic === true) out.push(make(file, lineOf(text, '"usesCleartextTraffic"'), 'expo-build-properties usesCleartextTraffic'));
  }
  return out;
}

function expoMajor(ctx) {
  for (const f of ctx.files) {
    if (!/(^|\/)package\.json$/.test(f) || isTestPath(f)) continue;
    const pkg = tryJson(ctx.read(f));
    const spec = pkg?.dependencies?.expo;
    const major = typeof spec === 'string' ? /(\d+)/.exec(spec)?.[1] : null;
    if (major) return { file: f, major: Number(major), line: lineOf(ctx.read(f), '"expo"') };
  }
  return null;
}

function targetSdk(ctx) {
  const make = (file, line, value, hint) =>
    finding(
      'android-target-sdk',
      'high',
      'android',
      file,
      line,
      `targetSdkVersion ${value} is below the Google Play minimum of ${MIN_TARGET_SDK}${hint ?? ''}. Updates targeting older API levels cannot be published.`,
      `Set targetSdkVersion to ${MIN_TARGET_SDK} or higher.`,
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

  const native = [...literals, ...(property ? [property] : defaults)];
  for (const t of native) if (t.value < MIN_TARGET_SDK) out.push(make(t.file, t.line, t.value));
  if (native.length > 0) return out;

  for (const { file, text, cfg } of loadExpo(ctx)) {
    const v = pluginOptions(cfg, 'expo-build-properties')?.android?.targetSdkVersion;
    if (typeof v === 'number') {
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

export function checkAndroid(ctx) {
  return [...riskyPermissions(ctx), ...targetSdk(ctx), ...debuggable(ctx), ...cleartext(ctx)];
}
