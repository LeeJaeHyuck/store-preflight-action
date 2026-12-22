import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byRule, GRADLE_OK, ids, INFO_OK, PBX, plist, scan, XCODEPROJ } from './helpers.js';

// Secrets are assembled at runtime so this file never contains a literal credential.
const aws = 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP';
const stripe = 'sk_' + 'live_' + 'abcdefghijklmnopqrstuvwx';
const google = 'AI' + 'za' + 'SyA-1234567890abcdefghijklmnopqrstu';
const github = 'gh' + 'p_' + 'a'.repeat(36);

const okApp = { version: '1.0.0', ios: { buildNumber: '1', bundleIdentifier: 'com.acme.shop' }, android: { versionCode: 1, package: 'com.acme.shop' } };

test('placeholders in app.json values are flagged with their line; real text and todo-app names are not', () => {
  const r = scan({ 'app.json': `{\n "expo": {\n "name": "TODO",\n "description": "Lorem ipsum dolor",\n "version": "1.0.0",\n "extra": { "privacy": "https://example.com/privacy" }\n }\n}` });
  const f = byRule(r, 'meta-placeholder');
  assert.deepEqual(f.map((x) => x.line), [3, 4, 6]);
  assert.ok(f.every((x) => x.severity === 'medium'));

  const ok = scan({ 'app.json': { expo: { ...okApp, name: 'Todo Planner', description: 'Plan your day. Example: add a task.', slug: 'todo-planner' } } });
  assert.equal(byRule(ok, 'meta-placeholder').length, 0);
});

test('placeholders in Info.plist, fastlane metadata, strings.xml and eas.json; not in comments or tests', () => {
  const r = scan({
    [XCODEPROJ]: PBX,
    'ios/App/Info.plist': INFO_OK.replace('</dict>\n</plist>', '<key>CFBundleDisplayName</key><string>FIXME name</string><!-- <key>X</key><string>TODO</string> --></dict></plist>'),
    'fastlane/metadata/en-US/description.txt': 'Great app.\nLorem ipsum dolor sit amet.',
    'android/app/src/main/res/values/strings.xml': '<resources>\n<!-- TODO later -->\n<string name="app_name">your-app-here</string>\n</resources>',
    'eas.json': { submit: { production: { ios: { appleId: 'you@example.com' } } } },
    '__tests__/app.json': { expo: { name: 'TODO' } },
  });
  const f = byRule(r, 'meta-placeholder');
  assert.deepEqual(f.map((x) => x.file).sort(), ['android/app/src/main/res/values/strings.xml', 'eas.json', 'fastlane/metadata/en-US/description.txt', 'ios/App/Info.plist']);
  assert.equal(f.find((x) => x.file.endsWith('description.txt')).line, 2);
});

test('placeholder strings in app.config.js are flagged but comments are not', () => {
  const r = scan({ 'app.config.js': "// TODO: remove\nmodule.exports = { expo: { name: 'App', extra: { api: 'https://example.com/v1' } } };\n" });
  const f = byRule(r, 'meta-placeholder');
  assert.equal(f.length, 1);
  assert.equal(f[0].line, 2);
});

test('default bundle ids are flagged across Expo, gradle and Xcode; real ids are not', () => {
  const r = scan({
    'app.json': { expo: { ...okApp, ios: { buildNumber: '1', bundleIdentifier: 'com.example.myapp' }, android: { versionCode: 1, package: 'com.example.myapp' } } },
    [XCODEPROJ]: 'PRODUCT_BUNDLE_IDENTIFIER = "org.reactjs.native.example.$(PRODUCT_NAME:rfc1034identifier)";\nPRODUCT_BUNDLE_IDENTIFIER = "org.reactjs.native.example.$(PRODUCT_NAME:rfc1034identifier)";',
    'android/app/build.gradle': GRADLE_OK.replace('com.acme.shop', 'com.example.rnapp'),
  });
  const f = byRule(r, 'meta-default-id');
  assert.deepEqual(f.map((x) => `${x.platform}:${x.severity}`).sort(), ['android:high', 'android:high', 'ios:high', 'ios:high']);
  assert.equal(f.filter((x) => x.file === XCODEPROJ).length, 1, 'deduplicated per id');

  assert.equal(byRule(scan({ 'app.json': { expo: okApp }, [XCODEPROJ]: PBX, 'android/app/build.gradle': GRADLE_OK }), 'meta-default-id').length, 0);
  assert.equal(byRule(scan({ 'app.json': { expo: { ...okApp, android: { versionCode: 1, package: 'com.examplecorp.app' } } } }), 'meta-default-id').length, 0);
});

test('hard-coded secrets are critical and redacted; Google keys are medium and only in code', () => {
  const r = scan({
    'src/config.ts': `export const a = "${aws}";\nexport const s = '${stripe}';\nexport const g = "${google}";\nconst t = "${github}";`,
    'android/app/src/main/AndroidManifest.xml': `<meta-data android:name="com.google.android.geo.API_KEY" android:value="${google}"/>`,
    'android/app/google-services.json': `{"api_key":[{"current_key":"${google}"}]}`,
  });
  const f = byRule(r, 'meta-secret');
  assert.deepEqual(f.map((x) => `${x.severity}:${x.line}`).sort(), ['critical:1', 'critical:2', 'critical:4', 'medium:3']);
  for (const x of f) {
    for (const secret of [aws, stripe, google, github]) assert.ok(!x.message.includes(secret), 'secret leaked into report');
  }
});

test('secrets in tests, docs examples, sample AWS keys and publishable keys are ignored', () => {
  const r = scan({
    'src/__tests__/a.test.ts': `const k = "${aws}";`,
    'test/b.js': `const k = "${stripe}";`,
    'src/c.ts': `const doc = "AKIAIOSFODNN7EXAMPLE"; const pk = "pk_` + `live_abcdefghijklmnopqrstuvwx";`,
    'package-lock.json': `{"integrity":"${google}"}`,
  });
  assert.equal(byRule(r, 'meta-secret').length, 0);
});

test('private key blocks are critical', () => {
  const r = scan({ 'src/key.js': 'const k = `-----BEGIN ' + 'RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----`;' });
  assert.equal(byRule(r, 'meta-secret')[0].severity, 'critical');
});

test('localhost URLs in production code are flagged; dev guards, comments, tests and configs are not', () => {
  const r = scan({
    'src/api.ts': 'export const API = "http://localhost:3000/v1";\nexport const WS = "ws://10.0.2.2:8080";',
    'src/dev.ts': 'const url = __DEV__ ? "http://localhost:3000" : "https://api.acme.com";',
    'src/guarded.ts': 'if (process.env.NODE_ENV !== "production") {\n  // dev only\n  fetch("http://127.0.0.1:4000");\n}',
    'src/note.ts': '// call http://localhost:3000 while developing\n/* http://localhost:1 */',
    'src/__tests__/x.test.ts': 'fetch("http://localhost:3000")',
    'relay/server.js': "http.createServer(h).listen(1); new URL(req.url, 'http://127.0.0.1');",
    'metro.config.js': 'const u = "http://localhost:8081";',
    'android/app/src/Main.kt': 'val u = if (BuildConfig.DEBUG) "http://10.0.2.2:3000" else "https://x.io"',
  });
  const f = byRule(r, 'meta-localhost-url');
  assert.deepEqual(f.map((x) => `${x.file}:${x.line}`), ['src/api.ts:1', 'src/api.ts:2']);
});

test('versions: Expo version, Info.plist keys and gradle versionCode/versionName', () => {
  const expo = scan({ 'app.json': { expo: { name: 'A' } } });
  const f = byRule(expo, 'meta-version');
  assert.deepEqual(f.map((x) => x.severity).sort(), ['low', 'low', 'medium']);

  assert.equal(byRule(scan({ 'app.json': { expo: { name: 'A' } }, 'eas.json': { build: { production: { autoIncrement: true } } } }), 'meta-version').length, 1, 'only version, build numbers auto-increment');
  assert.equal(byRule(scan({ 'app.json': { expo: { name: 'A' } }, 'app.config.ts': 'export default ({config}) => ({...config, version: "1.0.0"})' }), 'meta-version').length, 0, 'dynamic config may supply version');

  const ios = scan({ [XCODEPROJ]: PBX, 'ios/App/Info.plist': plist('<key>CFBundleIdentifier</key><string>x</string><key>CFBundleShortVersionString</key><string></string>') });
  assert.deepEqual(byRule(ios, 'meta-version').map((x) => x.message.split(' ')[0]).sort(), ['CFBundleShortVersionString', 'CFBundleVersion']);
  assert.equal(byRule(scan({ 'Other/Info.plist': plist('<key>Foo</key><string>bar</string>') }), 'meta-version').length, 0, 'non-bundle plists are skipped');

  const gradle = scan({ 'app/build.gradle': "apply plugin: 'com.android.application'\nandroid { defaultConfig { applicationId 'com.acme.a'\n targetSdkVersion 35 } }" });
  assert.deepEqual(byRule(gradle, 'meta-version').map((x) => x.message.split(' ')[0]).sort(), ['versionCode', 'versionName']);
  assert.equal(byRule(scan({ 'build.gradle.kts': 'plugins {\n id("com.android.application") version "8.5.0" apply false\n}' }), 'meta-version').length, 0, 'root project only declares the plugin');
  assert.equal(byRule(scan({ 'lib/build.gradle': "apply plugin: 'com.android.library'" }), 'meta-version').length, 0);
});

test('a complete, clean RN-style project has zero findings', () => {
  const r = scan({
    'package.json': { name: 'shop', dependencies: { 'react-native': '0.76.0' } },
    [XCODEPROJ]: PBX,
    'ios/App/Info.plist': INFO_OK.replace('</dict>\n</plist>', '<key>NSCameraUsageDescription</key><string>Scan product barcodes at checkout.</string></dict></plist>'),
    'ios/App/PrivacyInfo.xcprivacy': '<plist><dict><key>NSPrivacyAccessedAPITypes</key><array><dict><key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryUserDefaults</string></dict></array></dict></plist>',
    'ios/App/AppDelegate.mm': '#import "AppDelegate.h"\n// NSUserDefaults is used by the SDK\n[[NSUserDefaults standardUserDefaults] setBool:YES forKey:@"a"];',
    'android/app/build.gradle': GRADLE_OK,
    'android/app/src/main/AndroidManifest.xml': '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-permission android:name="android.permission.INTERNET"/><application android:label="x"/></manifest>',
    'src/App.tsx': 'const API = "https://api.acme.com";',
  });
  assert.deepEqual(ids(r), []);
});
