import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byRule, GRADLE_OK, ids, manifest, scan } from './helpers.js';

const MAIN = 'android/app/src/main/AndroidManifest.xml';
const GRADLE = 'android/app/build.gradle';
const perm = (n) => `<uses-permission android:name="android.permission.${n}" />`;

test('high-risk permissions are flagged with the right line; normal ones are not', () => {
  const r = scan({
    [MAIN]: manifest('', `${perm('INTERNET')}\n${perm('READ_SMS')}\n${perm('QUERY_ALL_PACKAGES')}\n${perm('CAMERA')}`),
    [GRADLE]: GRADLE_OK,
  });
  const f = byRule(r, 'android-risky-permission');
  assert.deepEqual(f.map((x) => x.message.split(' ')[0]), ['READ_SMS', 'QUERY_ALL_PACKAGES']);
  assert.deepEqual(f.map((x) => x.line), [3, 4]);
  assert.ok(f.every((x) => x.severity === 'high'));
});

test('permissions removed via tools:node, in comments, debug manifest or tests are ignored', () => {
  const r = scan({
    [MAIN]: manifest('', `<uses-permission android:name="android.permission.READ_SMS" tools:node="remove" />\n<!-- ${perm('READ_CALL_LOG')} -->`),
    'android/app/src/debug/AndroidManifest.xml': manifest('', perm('MANAGE_EXTERNAL_STORAGE')),
    'android/app/src/androidTest/AndroidManifest.xml': manifest('', perm('READ_SMS')),
    [GRADLE]: GRADLE_OK,
  });
  assert.deepEqual(ids(r), []);
});

test('Expo android.permissions honours blockedPermissions and the android.permission. prefix', () => {
  const r = scan({
    'app.json': { expo: { version: '1.0.0', android: { permissions: ['ACCESS_BACKGROUND_LOCATION', 'android.permission.READ_SMS', 'READ_CALL_LOG', 'CAMERA'], blockedPermissions: ['android.permission.READ_CALL_LOG'] } } },
  });
  assert.deepEqual(byRule(r, 'android-risky-permission').map((x) => x.message.split(' ')[0]).sort(), ['ACCESS_BACKGROUND_LOCATION', 'READ_SMS']);
});

test('targetSdkVersion below 36 is flagged for literals, ext variables and properties', () => {
  const literal = scan({ [GRADLE]: GRADLE_OK.replace('targetSdkVersion 36', 'targetSdkVersion 34') });
  const f = byRule(literal, 'android-target-sdk');
  assert.equal(f.length, 1);
  assert.equal(f[0].line, 3);

  const kts = scan({ 'app/build.gradle.kts': 'plugins { id("com.android.application") }\nandroid { defaultConfig { applicationId = "com.acme.a"\n targetSdk = 33\n versionCode = 1\n versionName = "1" } }' });
  assert.equal(byRule(kts, 'android-target-sdk').length, 1);

  const ext = scan({
    [GRADLE]: GRADLE_OK.replace('targetSdkVersion 36', 'targetSdkVersion rootProject.ext.targetSdkVersion'),
    'android/build.gradle': 'buildscript { ext { targetSdkVersion = 35 } }',
  });
  assert.equal(byRule(ext, 'android-target-sdk').length, 1);
  assert.equal(byRule(ext, 'android-target-sdk')[0].file, 'android/build.gradle');
});

test('targetSdkVersion 36+ and gradle.properties override of an Expo default do not warn', () => {
  assert.deepEqual(ids(scan({ [GRADLE]: GRADLE_OK })), []);
  const r = scan({
    [GRADLE]: GRADLE_OK.replace('targetSdkVersion 36', 'targetSdkVersion rootProject.ext.targetSdkVersion'),
    'android/build.gradle': "ext { targetSdkVersion = Integer.parseInt(findProperty('android.targetSdkVersion') ?: '35') }",
    'android/gradle.properties': 'android.targetSdkVersion=36\n',
  });
  assert.equal(byRule(r, 'android-target-sdk').length, 0);
});

test('Expo projects without an android folder: expo-build-properties and SDK version are used', () => {
  const explicit = scan({ 'app.json': { expo: { version: '1.0.0', plugins: [['expo-build-properties', { android: { targetSdkVersion: 35 } }]] } }, 'package.json': { dependencies: { expo: '~52.0.0' } } });
  assert.equal(byRule(explicit, 'android-target-sdk').length, 1);
  assert.equal(byRule(explicit, 'android-target-sdk')[0].file, 'app.json');

  const old = scan({ 'package.json': { dependencies: { expo: '~53.0.11' } } });
  const f = byRule(old, 'android-target-sdk');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /Expo SDK 53/);

  assert.equal(byRule(scan({ 'package.json': { dependencies: { expo: '~54.0.0' } } }), 'android-target-sdk').length, 0);
  const fixed = scan({ 'app.json': { expo: { version: '1', plugins: [['expo-build-properties', { android: { targetSdkVersion: 36 } }]] } }, 'package.json': { dependencies: { expo: '~53.0.0' } } });
  assert.equal(byRule(fixed, 'android-target-sdk').length, 0);
});

test('debuggable=true in the main manifest or release build type is critical; debug build type is fine', () => {
  const m = scan({ [MAIN]: manifest('android:debuggable="true"'), [GRADLE]: GRADLE_OK });
  assert.equal(byRule(m, 'android-debuggable')[0].severity, 'critical');
  assert.equal(byRule(m, 'android-debuggable')[0].line, 3);

  const g = scan({ [GRADLE]: `${GRADLE_OK}android {\n buildTypes {\n debug { debuggable true }\n release {\n minifyEnabled true\n debuggable true\n }\n }\n}\n` });
  const f = byRule(g, 'android-debuggable');
  assert.equal(f.length, 1);
  assert.equal(f[0].line, 11);

  const ok = scan({ [GRADLE]: `${GRADLE_OK}android { buildTypes { debug { debuggable true }\n release { minifyEnabled true } } }\n`, 'android/app/src/debug/AndroidManifest.xml': manifest('android:debuggable="true"') });
  assert.equal(byRule(ok, 'android-debuggable').length, 0);
});

test('cleartext traffic: manifest flag and network security config; localhost-only and debug-overrides are fine', () => {
  const m = scan({ [MAIN]: manifest('android:usesCleartextTraffic="true"'), [GRADLE]: GRADLE_OK });
  assert.equal(byRule(m, 'android-cleartext-traffic').length, 1);

  const nsc = (inner) => `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n${inner}\n</network-security-config>`;
  const NSC = 'android/app/src/main/res/xml/network_security_config.xml';
  assert.equal(byRule(scan({ [NSC]: nsc('<base-config cleartextTrafficPermitted="true" />') }), 'android-cleartext-traffic').length, 1);
  assert.equal(byRule(scan({ [NSC]: nsc('<domain-config cleartextTrafficPermitted="true"><domain>api.acme.com</domain></domain-config>') }), 'android-cleartext-traffic').length, 1);
  assert.equal(byRule(scan({ [NSC]: nsc('<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">10.0.2.2</domain><domain>localhost</domain></domain-config>') }), 'android-cleartext-traffic').length, 0);
  assert.equal(byRule(scan({ [NSC]: nsc('<base-config cleartextTrafficPermitted="false" />\n<debug-overrides><trust-anchors><certificates src="user" /></trust-anchors></debug-overrides>') }), 'android-cleartext-traffic').length, 0);
  assert.equal(byRule(scan({ 'android/app/src/debug/AndroidManifest.xml': manifest('android:usesCleartextTraffic="true"') }), 'android-cleartext-traffic').length, 0);
});
