import { SEVERITY_RANK } from './constants.js';
import { createContext } from './fs-scan.js';
import { checkAndroid } from './rules/android.js';
import { checkIos } from './rules/ios.js';
import { checkMeta } from './rules/meta.js';
import { globToRegExp } from './util.js';

/**
 * @param {{ root: string, platform?: 'all'|'ios'|'android', ignore?: string[] }} opts
 */
export function runScan({ root, platform = 'all', ignore = [] }) {
  const started = Date.now();
  const ctx = createContext(root);
  const ignoreRules = new Set(ignore.filter((i) => !/[/*.]/.test(i)));
  const ignorePaths = ignore.filter((i) => /[/*.]/.test(i)).map(globToRegExp);

  const seen = new Set();
  const findings = [...checkIos(ctx), ...checkAndroid(ctx), ...checkMeta(ctx)]
    .filter((f) => platform === 'all' || f.platform === 'all' || f.platform === platform)
    .filter((f) => !ignoreRules.has(f.ruleId) && !ignorePaths.some((re) => re.test(f.file)))
    .filter((f) => {
      const key = `${f.ruleId}|${f.file}|${f.line}|${f.message}`;
      return seen.has(key) ? false : (seen.add(key), true);
    })
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.file.localeCompare(b.file) || a.line - b.line);

  return { root, platform, findings, counts: countFindings(findings), durationMs: Date.now() - started };
}

export function countFindings(findings) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0, total: findings.length };
  for (const f of findings) counts[f.severity]++;
  return counts;
}

/** True when no finding is at or above the `failOn` severity. */
export function passes(findings, failOn) {
  if (failOn === 'none') return true;
  return !findings.some((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn]);
}
