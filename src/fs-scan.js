import fs from 'node:fs';
import path from 'node:path';

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'Pods', 'build', 'dist', '.gradle', 'DerivedData', '.expo', '.next', 'Carthage',
  '.idea', '.vscode', 'coverage', '.cxx', '.yarn', 'vendor', '.svn', '.hg', '.turbo', '.cache',
]);
const IGNORE_DIR_SUFFIX = /\.(xcassets|bundle|framework|xcframework|xcarchive|app|xcworkspace)$/;
const TEXT_EXT = new Set([
  '.json', '.plist', '.xml', '.gradle', '.kts', '.properties', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.java', '.kt', '.swift', '.m', '.mm', '.h', '.txt', '.xcprivacy', '.pbxproj',
]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 15;
const MAX_FILES = 100000;

const TEST_DIR = /^(__tests__|__mocks__|__fixtures__|tests?|e2e|fixtures?|examples?|docs?|\.storybook|storybook|androidTest|detox|cypress|mocks?)$|Tests?$/;
const TEST_FILE = /\.(test|spec|stories|mock|e2e)\.[cm]?[jt]sx?$|(^|\/)(jest\.(setup|config)|setupTests)\./;
const DEBUG_ONLY = /(^|\/)src\/(debug|\w*Debug)\//;

/** True for tests, mocks, examples and docs, which rules should not judge as production code. */
export function isTestPath(rel) {
  const parts = rel.split('/');
  if (parts.slice(0, -1).some((p) => TEST_DIR.test(p))) return true;
  return TEST_FILE.test(rel);
}

export function isDebugOnly(rel) {
  return DEBUG_ONLY.test(rel);
}

function walk(root) {
  const out = [];
  /** @type {[string, number][]} */
  const stack = [['', 0]];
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

/**
 * Read-only view of a project directory. Files are read lazily and cached.
 * @param {string} root
 */
export function createContext(root) {
  const files = walk(root);
  const cache = new Map();
  const memos = new Map();
  return {
    root,
    files,
    /** @param {string} rel */
    read(rel) {
      if (!cache.has(rel)) {
        let text = '';
        try {
          const abs = path.join(root, rel);
          if (fs.statSync(abs).size <= MAX_FILE_BYTES) text = fs.readFileSync(abs, 'utf8').replace(/^﻿/, '');
        } catch {
          /* unreadable file: treat as empty */
        }
        cache.set(rel, text);
      }
      return cache.get(rel);
    },
    /** Compute once per context. */
    memo(key, fn) {
      if (!memos.has(key)) memos.set(key, fn());
      return memos.get(key);
    },
  };
}
