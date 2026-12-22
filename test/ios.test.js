import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byRule, ids, INFO_OK, PBX, plist, scan, XCODEPROJ } from './helpers.js';

const base = { [XCODEPROJ]: PBX, 'ios/App/Info.plist': INFO_OK };
const MANIFEST = (cat) =>
  `<plist><dict><key>NSPrivacyAccessedAPITypes</key><array><dict><key>NSPrivacyAccessedAPIType</key><string>${cat}</string></dict></array></dict></plist>`;

test('required-reason API without PrivacyInfo.xcprivacy is flagged once per project', () => {
  const r = scan({
    ...base,
    'ios/App/Store.swift': 'let d = UserDefaults.standard\nlet t = ProcessInfo.processInfo.systemUptime',
  });
  const f = byRule(r, 'ios-privacy-manifest-missing');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'high');
  assert.equal(f[0].file, 'ios/App/Store.swift');
  assert.equal(f[0].line, 1);
  assert.match(f[0].message, /UserDefaults, system boot time/);
});

test('category missing from an existing manifest is flagged', () => {
  const r = scan({
    ...base,
    'ios/App/PrivacyInfo.xcprivacy': MANIFEST('NSPrivacyAccessedAPICategoryUserDefaults'),
    'ios/App/Files.m': '#import <Foundation/Foundation.h>\nNSDictionary *a = [fm attributesOfItemAtPath:p error:nil]; id d = a[NSFileModificationDate];',
    'ios/App/Defaults.m': '[NSUserDefaults standardUserDefaults];',
  });
  const f = byRule(r, 'ios-privacy-api-undeclared');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /NSPrivacyAccessedAPICategoryFileTimestamp/);
  assert.equal(f[0].line, 2);
});

test('declared categories, Expo privacyManifests, comments, Pods and tests do not trigger', () => {
  const declared = scan({
    ...base,
    'ios/App/PrivacyInfo.xcprivacy': MANIFEST('NSPrivacyAccessedAPICategoryUserDefaults'),
    'ios/App/Store.swift': 'UserDefaults.standard.set(1, forKey: "a")',
  });
  assert.deepEqual(ids(declared), []);

  const expo = scan({
    ...base,
    'app.json': { expo: { version: '1.0.0', ios: { privacyManifests: { NSPrivacyAccessedAPITypes: [{ NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults' }] } } } },
    'ios/App/Store.swift': 'UserDefaults.standard.set(1, forKey: "a")',
  });
  assert.equal(byRule(expo, 'ios-privacy-manifest-missing').length, 0);

  const noise = scan({
    ...base,
    'ios/App/A.m': '// [NSUserDefaults standardUserDefaults]\n/* mach_absolute_time() */',
    'ios/Pods/Lib/B.m': '[NSUserDefaults standardUserDefaults];',
    'ios/AppTests/C.swift': 'UserDefaults.standard.set(1, forKey: "a")',
  });
  assert.deepEqual(ids(noise), []);
});

test('stat() is only matched as a call, not as part of other identifiers', () => {
  const r = scan({ ...base, 'ios/App/A.m': 'int status = 1; [self.stat reset]; obj.stat = 2; reinstate(1);' });
  assert.equal(byRule(r, 'ios-privacy-manifest-missing').length, 0);
  const swift = scan({ ...base, 'ios/App/V.swift': 'stat("home.today", "+" + x)\nlet y = stat("b", c)' });
  assert.equal(byRule(swift, 'ios-privacy-manifest-missing').length, 0, 'a Swift helper named stat is not POSIX stat');
  const hit = scan({ ...base, 'ios/App/A.m': 'struct stat st; stat(path, &st);' });
  assert.equal(byRule(hit, 'ios-privacy-manifest-missing').length, 1);
});

test('permission text: empty and placeholder are high, Expo default is medium, real text passes', () => {
  const r = scan({
    ...base,
    'ios/App/Info.plist': plist(
      [
        '<key>CFBundleIdentifier</key><string>x</string><key>CFBundleShortVersionString</key><string>1</string><key>CFBundleVersion</key><string>1</string>',
        '<key>NSCameraUsageDescription</key><string></string>',
        '<key>NSPhotoLibraryUsageDescription</key><string>TODO</string>',
        '<key>NSMicrophoneUsageDescription</key><string>Allow $(PRODUCT_NAME) to access your microphone</string>',
        '<key>NSLocationWhenInUseUsageDescription</key><string>Shows nearby stores on the map.</string>',
        '<key>NSContactsUsageDescription</key><string>Add photos to your todo list items</string>',
      ].join('\n'),
    ),
  });
  const f = byRule(r, 'ios-permission-text');
  const sev = Object.fromEntries(f.map((x) => [x.message.split(' ')[0], x.severity]));
  assert.deepEqual(sev, { NSCameraUsageDescription: 'high', NSPhotoLibraryUsageDescription: 'high', NSMicrophoneUsageDescription: 'medium' });
});

test('permission text is also read from app.json ios.infoPlist', () => {
  const r = scan({ 'app.json': { expo: { version: '1.0.0', ios: { infoPlist: { NSCameraUsageDescription: '   ', NSFaceIDUsageDescription: 'Unlock your vault with Face ID.' } } } } });
  const f = byRule(r, 'ios-permission-text');
  assert.equal(f.length, 1);
  assert.equal(f[0].file, 'app.json');
  assert.equal(f[0].line, 6);
});

test('ATS: NSAllowsArbitraryLoads true warns, false and exception domains do not', () => {
  const on = scan({ ...base, 'ios/App/Info.plist': plist('<key>CFBundleIdentifier</key><string>x</string><key>CFBundleShortVersionString</key><string>1</string><key>CFBundleVersion</key><string>1</string>\n<key>NSAppTransportSecurity</key><dict>\n<key>NSAllowsArbitraryLoads</key>\n<true/></dict>') });
  const f = byRule(on, 'ios-ats-arbitrary-loads');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'medium');
  assert.equal(f[0].line, 7);

  const off = scan({ ...base, 'ios/App/Info.plist': INFO_OK.replace('</dict>\n</plist>', '<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><false/><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>') });
  assert.equal(byRule(off, 'ios-ats-arbitrary-loads').length, 0);

  const expo = scan({ 'app.json': { expo: { version: '1', ios: { infoPlist: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } } } } } });
  assert.equal(byRule(expo, 'ios-ats-arbitrary-loads').length, 1);
});

test('plist comments are ignored', () => {
  const r = scan({ ...base, 'ios/App/Info.plist': INFO_OK.replace('</dict>\n</plist>', '<!-- <key>NSCameraUsageDescription</key><string></string> --></dict></plist>') });
  assert.deepEqual(ids(r), []);
});
