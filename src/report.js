import path from 'node:path';
import { COMMENT_MARKER, REPO_URL } from './constants.js';

const ICON = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵' };
const COLOR = { critical: '\x1b[1;31m', high: '\x1b[31m', medium: '\x1b[33m', low: '\x1b[36m' };
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const summaryLine = (c) => `${c.critical} critical, ${c.high} high, ${c.medium} medium, ${c.low} low`;

/** Plain-text report for terminals and CI logs. */
export function formatText(result, { version, failOn, passed, color = false }) {
  const paint = (code, s) => (color ? `${code}${s}${RESET}` : s);
  const lines = [`StorePreflight ${version} · platform: ${result.platform} · ${result.durationMs} ms`, ''];
  if (result.findings.length === 0) lines.push('No issues found.', '');
  for (const f of result.findings) {
    lines.push(`${paint(COLOR[f.severity], f.severity.toUpperCase().padEnd(8))} ${f.ruleId}  ${paint(DIM, `${f.file}:${f.line}`)}`);
    lines.push(`  ${f.message}`);
    if (f.fix) lines.push(`  Fix: ${f.fix}`);
    lines.push('');
  }
  lines.push(`${result.counts.total} issue(s): ${summaryLine(result.counts)}`);
  lines.push(passed ? 'PASSED' : `FAILED (fail-on: ${failOn})`);
  return lines.join('\n');
}

export function formatJson(result, { version, failOn, passed }) {
  return JSON.stringify({ version, platform: result.platform, failOn, passed, counts: result.counts, findings: result.findings }, null, 2);
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Markdown for the PR comment and job summary. Starts with a hidden marker so it can be updated in place. */
export function formatMarkdown(result, { version, failOn, passed, maxRows = 50 }) {
  const c = result.counts;
  const lines = [COMMENT_MARKER];
  lines.push(passed ? '## ✅ StorePreflight: passed' : '## ❌ StorePreflight: store rejection risks found', '');
  lines.push(`${c.total} issue(s): ${summaryLine(c)} · fail-on: \`${failOn}\``, '');
  if (c.total > 0) {
    lines.push('| Severity | Rule | Location | Issue |', '| --- | --- | --- | --- |');
    for (const f of result.findings.slice(0, maxRows)) {
      const fix = f.fix ? `<br>**Fix:** ${cell(f.fix)}` : '';
      lines.push(`| ${ICON[f.severity]} ${f.severity} | \`${f.ruleId}\` | \`${cell(f.file)}:${f.line}\` | ${cell(f.message)}${fix} |`);
    }
    if (c.total > maxRows) lines.push('', `…and ${c.total - maxRows} more. Run the CLI locally for the full list.`);
  }
  lines.push('', `<sub>StorePreflight ${version} · offline, deterministic, no API keys · [store-preflight-action](${REPO_URL})</sub>`);
  return lines.join('\n');
}

const escData = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escProp = (s) => escData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** GitHub workflow commands that show up as inline annotations on files and lines. */
export function formatAnnotations(findings, { root, workspace }) {
  return findings.map((f) => {
    const cmd = f.severity === 'critical' || f.severity === 'high' ? 'error' : f.severity === 'medium' ? 'warning' : 'notice';
    let file = f.file;
    if (workspace) {
      const rel = path.relative(workspace, path.join(root, f.file)).split(path.sep).join('/');
      if (!rel.startsWith('..')) file = rel;
    }
    const text = f.fix ? `${f.message} Fix: ${f.fix}` : f.message;
    return `::${cmd} file=${escProp(file)},line=${f.line},title=${escProp(`StorePreflight ${f.ruleId}`)}::${escData(text)}`;
  });
}
