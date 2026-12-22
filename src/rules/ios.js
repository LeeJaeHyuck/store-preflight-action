import { infoPlists, loadExpo } from '../config-files.js';
import { isTestPath } from '../fs-scan.js';
import { finding, lineAt, lineOf, stripCComments, stripXmlComments } from '../util.js';

const NATIVE_SOURCE = /\.(m|mm|swift|h)$/;

/** Apple "required reason" API categories and the symbols that reveal their use. */
const REQUIRED_REASON_APIS = [
  { category: 'NSPrivacyAccessedAPICategoryUserDefaults', label: 'UserDefaults', re: /\b(?:NSUserDefaults|UserDefaults)\b/ },
  {
    category: 'NSPrivacyAccessedAPICategoryFileTimestamp',
    label: 'file timestamp',
    re: /\b(?:NSFileCreationDate|NSFileModificationDate|NSURLContentModificationDateKey|NSURLCreationDateKey|NSURLContentAccessDateKey|contentModificationDateKey|creationDateKey|contentAccessDateKey|fileModificationDate|fileCreationDate|getattrlist|getattrlistbulk)\b|(?<![\w.])[fl]?stat\s*\([^)\n]*&\w/,
  },
  {
    category: 'NSPrivacyAccessedAPICategorySystemBootTime',
    label: 'system boot time',
    re: /\b(?:systemUptime|mach_absolute_time|mach_continuous_time|clock_gettime_nsec_np|KERN_BOOTTIME)\b|kern\.boottime/,
  },
  {
    category: 'NSPrivacyAccessedAPICategoryDiskSpace',
    label: 'disk space',
    re: /\b(?:NSFileSystemFreeSize|NSFileSystemSize|NSURLVolumeAvailableCapacityKey|NSURLVolumeAvailableCapacityForImportantUsageKey|NSURLVolumeAvailableCapacityForOpportunisticUsageKey|NSURLVolumeTotalCapacityKey|volumeAvailableCapacityKey|volumeAvailableCapacityForImportantUsageKey|volumeAvailableCapacityForOpportunisticUsageKey|volumeTotalCapacityKey|systemFreeSize|statfs|fstatfs|statvfs|fstatvfs)\b/,
  },
  { category: 'NSPrivacyAccessedAPICategoryActiveKeyboards', label: 'active keyboards', re: /\bactiveInputModes\b/ },
];

/** Top-most directories that contain an Xcode project. */
function iosRoots(ctx) {
  const roots = ctx.files
    .filter((f) => f.endsWith('.xcodeproj/project.pbxproj'))
    .map((f) => f.split('/').slice(0, -2).join('/'));
  const unique = [...new Set(roots)].sort((a, b) => a.length - b.length);
  return unique.filter((r, i) => !unique.slice(0, i).some((p) => p === '' || r.startsWith(`${p}/`)));
}

function privacyManifest(ctx) {
  const expoDeclared = new Set();
  for (const { cfg } of loadExpo(ctx)) {
    for (const t of cfg.ios?.privacyManifests?.NSPrivacyAccessedAPITypes ?? []) {
      if (t?.NSPrivacyAccessedAPIType) expoDeclared.add(t.NSPrivacyAccessedAPIType);
    }
  }

  const out = [];
  for (const root of iosRoots(ctx)) {
    const inRoot = (f) => root === '' || f.startsWith(`${root}/`);
    const manifests = ctx.files.filter((f) => f.endsWith('.xcprivacy') && inRoot(f) && !isTestPath(f));
    const declared = new Set(expoDeclared);
    for (const m of manifests) for (const c of stripXmlComments(ctx.read(m)).match(/NSPrivacyAccessedAPICategory\w+/g) ?? []) declared.add(c);

    const used = new Map();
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

    if (manifests.length === 0) {
      const first = undeclared[0];
      out.push(
        finding(
          'ios-privacy-manifest-missing',
          'high',
          'ios',
          first.file,
          first.line,
          `Uses required-reason APIs (${undeclared.map((u) => u.api.label).join(', ')}) but no PrivacyInfo.xcprivacy exists. App Store Connect rejects uploads that lack declared reasons (ITMS-91053).`,
          'Add PrivacyInfo.xcprivacy with NSPrivacyAccessedAPITypes listing each category and an approved reason code.',
        ),
      );
    } else {
      for (const u of undeclared) {
        out.push(
          finding(
            'ios-privacy-api-undeclared',
            'high',
            'ios',
            u.file,
            u.line,
            `${u.api.label} API is used but ${u.api.category} is not declared in PrivacyInfo.xcprivacy.`,
            `Add ${u.api.category} with an approved reason to NSPrivacyAccessedAPITypes.`,
          ),
        );
      }
    }
  }
  return out;
}

const EMPTY_OR_PLACEHOLDER =
  /^\s*(?:|todo|tbd|fixme|xxx+|placeholder|description|text|test|permission|n\/?a|\.{3}|-|change ?me|replace ?me|your (?:description|text|message|reason) here)\s*[.!]?\s*$|lorem ipsum/i;
const MARKER_WORDS = /\b(?:TODO|FIXME|TBD)\b/;
const GENERIC_DEFAULT = /^\s*Allow \$\(PRODUCT_NAME\) to (?:access|use) (?:your|the) [\w ]+?\.?\s*$/;

function permissionIssue(value) {
  if (EMPTY_OR_PLACEHOLDER.test(value) || MARKER_WORDS.test(value)) return { severity: 'high', what: value.trim() === '' ? 'is empty' : `is a placeholder ("${value.trim().slice(0, 40)}")` };
  if (GENERIC_DEFAULT.test(value)) return { severity: 'medium', what: `is the generic default text ("${value.trim()}")` };
  return null;
}

function permissionText(ctx) {
  const out = [];
  const report = (file, line, key, issue) =>
    out.push(
      finding(
        'ios-permission-text',
        issue.severity,
        'ios',
        file,
        line,
        `${key} ${issue.what}. Apple rejects apps whose permission prompt does not explain why access is needed (guideline 5.1.1).`,
        'Write a specific, user-facing sentence describing what the feature does with this permission.',
      ),
    );

  for (const { file, entries } of infoPlists(ctx)) {
    for (const e of entries) {
      if (e.kind !== 'string' || !/^NS\w+UsageDescription$/.test(e.key)) continue;
      const issue = permissionIssue(e.value);
      if (issue) report(file, e.line, e.key, issue);
    }
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    for (const [key, value] of Object.entries(cfg.ios?.infoPlist ?? {})) {
      if (typeof value !== 'string' || !/^NS\w+UsageDescription$/.test(key)) continue;
      const issue = permissionIssue(value);
      if (issue) report(file, lineOf(text, `"${key}"`), key, issue);
    }
  }
  return out;
}

function appTransportSecurity(ctx) {
  const out = [];
  const make = (file, line) =>
    finding(
      'ios-ats-arbitrary-loads',
      'medium',
      'ios',
      file,
      line,
      'NSAllowsArbitraryLoads is true, which disables App Transport Security for every domain. App Review asks for a justification.',
      'Remove it and list only the domains that need HTTP under NSExceptionDomains.',
    );
  for (const { file, entries } of infoPlists(ctx)) {
    const e = entries.find((x) => x.key === 'NSAllowsArbitraryLoads' && x.kind === 'true');
    if (e) out.push(make(file, e.line));
  }
  for (const { file, text, cfg } of loadExpo(ctx)) {
    if (cfg.ios?.infoPlist?.NSAppTransportSecurity?.NSAllowsArbitraryLoads === true) out.push(make(file, lineOf(text, '"NSAllowsArbitraryLoads"')));
  }
  return out;
}

export function checkIos(ctx) {
  return [...privacyManifest(ctx), ...permissionText(ctx), ...appTransportSecurity(ctx)];
}
