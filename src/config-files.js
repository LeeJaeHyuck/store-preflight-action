import { isTestPath } from './fs-scan.js';
import { plistEntries, tryJson } from './util.js';

/**
 * Static Expo configs (app.json / app.config.json). Dynamic app.config.js/ts are never executed.
 * @returns {{ file: string, text: string, cfg: any }[]}
 */
export function loadExpo(ctx) {
  return ctx.memo('expo', () => {
    const out = [];
    for (const file of ctx.files) {
      if (!/(^|\/)app(\.config)?\.json$/.test(file) || isTestPath(file)) continue;
      const text = ctx.read(file);
      const json = tryJson(text);
      if (!json || typeof json !== 'object') continue;
      const cfg = json.expo && typeof json.expo === 'object' ? json.expo : file.endsWith('app.config.json') ? json : null;
      if (cfg) out.push({ file, text, cfg });
    }
    return out;
  });
}

export function dynamicExpoConfigs(ctx) {
  return ctx.files.filter((f) => /(^|\/)app\.config\.[cm]?[jt]s$/.test(f) && !isTestPath(f));
}

/** Info.plist files of app/extension targets. */
export function infoPlists(ctx) {
  return ctx.memo('plists', () =>
    ctx.files
      .filter((f) => /(^|\/)Info\.plist$/.test(f) && !isTestPath(f))
      .map((file) => {
        const text = ctx.read(file);
        return { file, text, entries: plistEntries(text) };
      }),
  );
}

/** Options of an Expo config plugin: `["name", {...}]` entries in `plugins`. */
export function pluginOptions(cfg, name) {
  for (const p of cfg?.plugins ?? []) if (Array.isArray(p) && p[0] === name && p[1] && typeof p[1] === 'object') return p[1];
  return null;
}
