import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { FAIL_ON, PLATFORMS } from './constants.js';
import { formatJson, formatText } from './report.js';
import { passes, runScan } from './scan.js';

const HELP = `StorePreflight ${pkg.version}: catch App Store and Google Play rejection causes before you submit.

Usage: store-preflight [path] [options]

  path                 Project folder to scan (default: current directory)
  --platform <p>       all | ios | android (default: all)
  --fail-on <level>    none | critical | high | medium (default: high)
  --ignore <x>         Rule id or path glob to skip; repeat or comma-separate
  --json               Print machine-readable JSON
  -h, --help           Show this help
  -v, --version        Show the version

Exit codes: 0 passed, 1 gate failed, 2 usage or runtime error.`;

/**
 * @param {string[]} argv
 * @param {{ stdout?: (s: string) => void, stderr?: (s: string) => void, cwd?: string, env?: NodeJS.ProcessEnv, isTTY?: boolean }} io
 * @returns {number} exit code
 */
export function main(argv, io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(`${s}\n`));
  const err = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));
  const env = io.env ?? process.env;

  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        platform: { type: 'string', default: 'all' },
        'fail-on': { type: 'string', default: 'high' },
        ignore: { type: 'string', multiple: true, default: [] },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (e) {
    err(`${e.message}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) return out(HELP), 0;
  if (values.version) return out(pkg.version), 0;

  const platform = /** @type {'all'|'ios'|'android'} */ (values.platform);
  const failOn = /** @type {'none'|'critical'|'high'|'medium'} */ (values['fail-on']);
  if (!PLATFORMS.includes(platform)) return err(`Invalid --platform "${platform}". Use ${PLATFORMS.join(', ')}.`), 2;
  if (!FAIL_ON.includes(failOn)) return err(`Invalid --fail-on "${failOn}". Use ${FAIL_ON.join(', ')}.`), 2;
  if (positionals.length > 1) return err(`Expected one path, got ${positionals.length}.`), 2;

  const root = path.resolve(io.cwd ?? process.cwd(), positionals[0] ?? '.');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return err(`Not a directory: ${root}`), 2;

  try {
    const ignore = values.ignore.flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
    const result = runScan({ root, platform, ignore });
    const passed = passes(result.findings, failOn);
    const info = { version: pkg.version, failOn, passed };
    if (values.json) out(formatJson(result, info));
    else out(formatText(result, { ...info, color: (io.isTTY ?? process.stdout.isTTY) && !env.NO_COLOR }));
    return passed ? 0 : 1;
  } catch (e) {
    err(`StorePreflight failed: ${e.message}`);
    return 2;
  }
}
