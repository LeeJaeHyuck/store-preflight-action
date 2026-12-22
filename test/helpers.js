import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runScan } from '../src/scan.js';

const dirs = [];

/** Create a throwaway project from a { relativePath: contents } map. Secrets are built at runtime, never stored literally. */
export function project(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spf-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return dir;
}

process.on('exit', () => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

export const scan = (files, opts = {}) => runScan({ root: project(files), ...opts });
export const ids = (result) => result.findings.map((f) => f.ruleId);
export const byRule = (result, id) => result.findings.filter((f) => f.ruleId === id);

export const plist = (body) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;

export const manifest = (appAttrs = '', body = '') =>
  `<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">\n${body}\n<application android:label="@string/app_name" ${appAttrs}></application>\n</manifest>\n`;

export const XCODEPROJ = 'ios/App.xcodeproj/project.pbxproj';
export const PBX = 'PRODUCT_BUNDLE_IDENTIFIER = "com.acme.shop";';
export const GRADLE_OK = `plugins { id 'com.android.application' }\nandroid { defaultConfig { applicationId "com.acme.shop"\n targetSdkVersion 36\n versionCode 3\n versionName "1.2" } }\n`;
export const INFO_OK = plist(
  '<key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string>',
);
