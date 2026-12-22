import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { runAction } from '../src/action.js';
import { main } from '../src/cli.js';
import { COMMENT_MARKER } from '../src/constants.js';
import { upsertPrComment } from '../src/github.js';
import { formatAnnotations, formatMarkdown } from '../src/report.js';
import { passes } from '../src/scan.js';
import { GRADLE_OK, manifest, project, scan } from './helpers.js';

const aws = 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP';
const BAD = {
  'android/app/build.gradle': GRADLE_OK.replace('targetSdkVersion 35', 'targetSdkVersion 33'), // high
  'android/app/src/main/AndroidManifest.xml': manifest('', '<uses-permission android:name="android.permission.READ_SMS" />'), // high
  'src/a.ts': `const k = "${aws}";`, // critical
  'app.json': { expo: { name: 'App, v1: "x"', version: '1.0.0', description: 'TODO' } }, // medium
};

const cli = (argv) => {
  const out = [];
  const err = [];
  const code = main(argv, { stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: false, env: {} });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

test('fail-on gate: thresholds map to pass/fail', () => {
  const r = scan(BAD);
  assert.deepEqual(r.counts, { critical: 1, high: 2, medium: 1, low: 0, total: 4 });
  assert.equal(passes(r.findings, 'none'), true);
  assert.equal(passes(r.findings, 'critical'), false);
  const onlyMedium = scan({ 'app.json': BAD['app.json'] });
  assert.equal(passes(onlyMedium.findings, 'high'), true);
  assert.equal(passes(onlyMedium.findings, 'medium'), false);
});

test('CLI exit codes: 0 pass, 1 gate failed, 2 error', () => {
  const dir = project(BAD);
  const clean = project({ 'src/a.ts': 'export {};' });
  assert.equal(cli([clean]).code, 0);
  assert.equal(cli([dir]).code, 1);
  assert.equal(cli([dir, '--fail-on', 'none']).code, 0);
  assert.equal(cli([dir, '--fail-on', 'bogus']).code, 2);
  assert.equal(cli([dir, '--platform', 'windows']).code, 2);
  assert.equal(cli([path.join(dir, 'missing')]).code, 2);
  assert.equal(cli(['--nope']).code, 2);
  assert.equal(cli(['--help']).code, 0);
});

test('CLI --platform, --ignore and --json', () => {
  const dir = project(BAD);
  const android = JSON.parse(cli([dir, '--platform', 'android', '--json']).out);
  assert.ok(android.findings.every((f) => f.platform !== 'ios'));
  assert.equal(android.counts.high, 2);

  const ignored = JSON.parse(cli([dir, '--json', '--ignore', 'meta-secret', '--ignore', 'android-risky-permission,src/**']).out);
  assert.deepEqual(ignored.findings.map((f) => f.ruleId).sort(), ['android-target-sdk', 'meta-placeholder']);
  assert.equal(ignored.passed, false);

  const none = JSON.parse(cli([dir, '--json', '--fail-on', 'none']).out);
  assert.equal(none.passed, true);
});

test('CLI text report is plain without a TTY and never prints the secret', () => {
  const { out } = cli([project(BAD)]);
  assert.match(out, /CRITICAL +meta-secret +src\/a\.ts:1/);
  assert.match(out, /FAILED \(fail-on: high\)/);
  assert.ok(!out.includes(aws));
  assert.ok(!out.includes('\x1b['));
});

test('PR markdown has the hidden marker, a verdict and escapes table pipes', () => {
  const r = scan({ 'app.json': { expo: { name: 'a | b', version: '1', description: 'TODO' } } });
  const md = formatMarkdown(r, { version: '1.0.0', failOn: 'medium', passed: false });
  assert.ok(md.startsWith(COMMENT_MARKER));
  assert.match(md, /## ❌ StorePreflight/);
  assert.match(md, /\| 🟡 medium \| `meta-placeholder` \| `app\.json:\d+` \|/);
  const clean = formatMarkdown(scan({}), { version: '1.0.0', failOn: 'high', passed: true });
  assert.match(clean, /## ✅ StorePreflight: passed/);
  assert.match(clean, /0 issue\(s\)/);
});

test('annotations: severity mapping, workspace-relative paths and escaping', () => {
  const root = project(BAD);
  const r = scan(BAD);
  const lines = formatAnnotations(
    [...r.findings, { ruleId: 'x', severity: 'low', platform: 'all', file: 'a:b,c.txt', line: 2, message: '50%\nnext' }],
    { root: path.join(root, 'android'), workspace: root },
  );
  assert.ok(lines.some((l) => l.startsWith('::error file=android/')));
  assert.ok(lines.some((l) => l.startsWith('::warning file=')));
  assert.ok(lines.includes('::notice file=android/a%3Ab%2Cc.txt,line=2,title=StorePreflight x::50%25%0Anext'));
});

test('upsertPrComment creates when no marker exists and updates when it does', async () => {
  const calls = [];
  const make = (existing) => async (url, init = {}) => {
    calls.push(`${init.method ?? 'GET'} ${url.replace('https://api.github.com', '')}`);
    const json = init.method ? { id: 1 } : existing;
    return { ok: true, status: 200, json: async () => json };
  };
  const args = { token: 't', repository: 'o/r', issueNumber: 7, body: `${COMMENT_MARKER}\nbody` };

  assert.equal(await upsertPrComment({ ...args, fetchImpl: make([{ id: 5, body: 'unrelated' }]) }), 'created');
  assert.deepEqual(calls, ['GET /repos/o/r/issues/7/comments?per_page=100&page=1', 'POST /repos/o/r/issues/7/comments']);

  calls.length = 0;
  assert.equal(await upsertPrComment({ ...args, fetchImpl: make([{ id: 5, body: `old\n${COMMENT_MARKER}` }]) }), 'updated');
  assert.deepEqual(calls, ['GET /repos/o/r/issues/7/comments?per_page=100&page=1', 'PATCH /repos/o/r/issues/comments/5']);

  await assert.rejects(upsertPrComment({ ...args, fetchImpl: async () => ({ ok: false, status: 403 }) }), /403/);
});

function actionEnv(dir, extra = {}) {
  const tmp = project({ 'event.json': { pull_request: { number: 42 } }, 'out.txt': '', 'summary.md': '' });
  return {
    env: {
      GITHUB_WORKSPACE: dir,
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: path.join(tmp, 'event.json'),
      GITHUB_OUTPUT: path.join(tmp, 'out.txt'),
      GITHUB_STEP_SUMMARY: path.join(tmp, 'summary.md'),
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_API_URL: 'https://api.github.com',
      'INPUT_GITHUB-TOKEN': 'tok',
      ...extra,
    },
    outputs: () => Object.fromEntries(fs.readFileSync(path.join(tmp, 'out.txt'), 'utf8').trim().split('\n').map((l) => l.split('='))),
    summary: () => fs.readFileSync(path.join(tmp, 'summary.md'), 'utf8'),
  };
}

test('Action: outputs, annotations, PR comment and failing gate', async () => {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ method: init.method ?? 'GET', url, body: init.body });
    return { ok: true, status: 200, json: async () => (init.method ? { id: 1 } : []) };
  };
  const lines = [];
  const { env, outputs, summary } = actionEnv(project(BAD));
  const code = await runAction(env, { write: (s) => lines.push(s), fetchImpl });

  assert.equal(code, 1);
  assert.deepEqual(outputs(), { 'critical-count': '1', 'high-count': '2', 'total-count': '4', passed: 'false' });
  assert.ok(lines.some((l) => l.startsWith('::error file=src/a.ts,line=1,')));
  assert.ok(lines.some((l) => l.startsWith('::warning file=app.json,')));
  assert.ok(lines.some((l) => l.startsWith('::error::StorePreflight found 4 issue(s)')));
  assert.ok(!lines.join('\n').includes(aws));
  assert.ok(summary().includes(COMMENT_MARKER));
  const post = requests.find((r) => r.method === 'POST');
  assert.ok(post.url.endsWith('/issues/42/comments'));
  assert.ok(JSON.parse(post.body).body.includes(COMMENT_MARKER));
});

test('Action: fail-on none passes, comment can be disabled, comment errors only warn', async () => {
  const lines = [];
  const noFetch = async () => assert.fail('should not call the API');
  const a = actionEnv(project(BAD), { 'INPUT_FAIL-ON': 'none', INPUT_COMMENT: 'false' });
  assert.equal(await runAction(a.env, { write: (s) => lines.push(s), fetchImpl: noFetch }), 0);
  assert.equal(a.outputs().passed, 'true');

  const b = actionEnv(project(BAD), { 'INPUT_FAIL-ON': 'none' });
  const out = [];
  const code = await runAction(b.env, { write: (s) => out.push(s), fetchImpl: async () => ({ ok: false, status: 403 }) });
  assert.equal(code, 0);
  assert.ok(out.some((l) => l.startsWith('::warning::Could not post the PR comment')));

  const push = actionEnv(project(BAD), { 'INPUT_FAIL-ON': 'none', GITHUB_EVENT_NAME: 'push' });
  assert.equal(await runAction(push.env, { write: () => {}, fetchImpl: noFetch }), 0);
});

test('Action: invalid inputs fail with an error annotation; path input is workspace-relative', async () => {
  const out = [];
  assert.equal(await runAction({ GITHUB_WORKSPACE: project({}), 'INPUT_FAIL-ON': 'nope' }, { write: (s) => out.push(s) }), 1);
  assert.match(out[0], /^::error::Invalid fail-on/);

  const ws = project({ 'apps/mobile/src/a.ts': `const k = "${aws}";` });
  const a = actionEnv(ws, { INPUT_PATH: 'apps/mobile', INPUT_COMMENT: 'false' });
  const lines = [];
  await runAction(a.env, { write: (s) => lines.push(s) });
  assert.ok(lines.some((l) => l.startsWith('::error file=apps/mobile/src/a.ts,line=1')));
  assert.equal(await runAction({ ...a.env, INPUT_PATH: 'missing' }, { write: (s) => lines.push(s) }), 1);
});
