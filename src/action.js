import fs from 'node:fs';
import path from 'node:path';
import pkg from '../package.json' with { type: 'json' };
import { FAIL_ON, PLATFORMS } from './constants.js';
import { upsertPrComment } from './github.js';
import { formatAnnotations, formatMarkdown, formatText } from './report.js';
import { passes, runScan } from './scan.js';

const input = (env, name, fallback = '') => (env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`] ?? '').trim() || fallback;

/**
 * GitHub Action entry. Returns the process exit code (0 or 1).
 * @param {NodeJS.ProcessEnv} env
 * @param {{ write?: (s: string) => void, fetchImpl?: (url: string, init?: any) => Promise<any> }} deps
 */
export async function runAction(env = process.env, { write = (s) => console.log(s), fetchImpl = fetch } = {}) {
  const platform = /** @type {'all'|'ios'|'android'} */ (input(env, 'platform', 'all'));
  const failOn = /** @type {'none'|'critical'|'high'|'medium'} */ (input(env, 'fail-on', 'high'));
  if (!PLATFORMS.includes(platform)) return write(`::error::Invalid platform "${platform}". Use ${PLATFORMS.join(', ')}.`), 1;
  if (!FAIL_ON.includes(failOn)) return write(`::error::Invalid fail-on "${failOn}". Use ${FAIL_ON.join(', ')}.`), 1;

  const workspace = env.GITHUB_WORKSPACE || process.cwd();
  const root = path.resolve(workspace, input(env, 'path', '.'));
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return write(`::error::Path not found: ${input(env, 'path', '.')}`), 1;

  const ignore = input(env, 'ignore').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const result = runScan({ root, platform, ignore });
  const passed = passes(result.findings, failOn);
  const info = { version: pkg.version, failOn, passed };

  write(formatText(result, info));
  for (const line of formatAnnotations(result.findings, { root, workspace })) write(line);

  const c = result.counts;
  if (env.GITHUB_OUTPUT) {
    fs.appendFileSync(env.GITHUB_OUTPUT, `critical-count=${c.critical}\nhigh-count=${c.high}\ntotal-count=${c.total}\npassed=${passed}\n`);
  }
  const markdown = formatMarkdown(result, info);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);

  const token = input(env, 'github-token');
  if (input(env, 'comment', 'true') !== 'false' && token && /^pull_request/.test(env.GITHUB_EVENT_NAME ?? '')) {
    try {
      const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
      const issueNumber = event.pull_request?.number ?? event.number;
      if (issueNumber) {
        const action = await upsertPrComment({
          fetchImpl,
          token,
          apiUrl: env.GITHUB_API_URL,
          repository: env.GITHUB_REPOSITORY,
          issueNumber,
          body: markdown,
        });
        write(`PR comment ${action}.`);
      }
    } catch (e) {
      write(`::warning::Could not post the PR comment (${e.message}). Grant "pull-requests: write" to the job; PRs from forks cannot comment.`);
    }
  }

  if (!passed) write(`::error::StorePreflight found ${c.total} issue(s); the gate is set to fail on "${failOn}" or above.`);
  return passed ? 0 : 1;
}
