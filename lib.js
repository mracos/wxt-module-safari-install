import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * LaunchServices' registration tool. xcodebuild registers the DerivedData copy
 * of the app too, so the installed one isn't the only extension Safari sees.
 */
export const LSREGISTER =
  '/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister';

export const DEFAULT_DEPLOYMENT_TARGET = '11.0';

/** Directories that hold build output, never the source project. */
const BUILD_DIRS = new Set(['DerivedData', 'build']);

/**
 * Find the single *.xcodeproj under root, skipping build-output dirs.
 *
 * @param {string} root
 * @returns {string | null}
 */
export function findXcodeproj(root) {
  const stack = [root];
  while (stack.length) {
    const dir = /** @type {string} */ (stack.pop());
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (e.name.endsWith('.xcodeproj')) return join(dir, e.name);
      if (!BUILD_DIRS.has(e.name)) stack.push(join(dir, e.name));
    }
  }
  return null;
}

/**
 * @param {string} dir
 * @param {string} name
 * @returns {string | null}
 */
export function findApp(dir, name) {
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && e.name === `${name}.app`) return join(dir, e.name);
    }
  } catch {
    /* no such dir */
  }
  return null;
}

/**
 * Flag-style env vars: set means on, unset means "defer to config". Without the
 * explicit off-switches `WXT_SAFARI_INSTALL=0` would read as truthy (every env
 * var is a string) and install anyway.
 *
 * @param {string | undefined} value
 * @returns {boolean | undefined}
 */
function envFlag(value) {
  if (value === undefined || value === '') return undefined;
  return value !== '0' && value.toLowerCase() !== 'false';
}

/**
 * Env overrides config, config overrides the default.
 *
 * @param {import('./index.d.ts').SafariInstallOptions} [options]
 * @param {Record<string, string | undefined>} [env]
 */
export function resolveOptions(options = {}, env = process.env) {
  return {
    team: options.team,
    sign: env.WXT_SAFARI_SIGN ?? options.sign ?? 'auto',
    install: envFlag(env.WXT_SAFARI_INSTALL) ?? options.install ?? false,
    dmg: envFlag(env.WXT_SAFARI_DMG) ?? options.dmg ?? false,
    notarize: envFlag(env.WXT_SAFARI_NOTARIZE) ?? options.notarize ?? false,
    deploymentTarget:
      env.WXT_SAFARI_DEPLOYMENT_TARGET ?? options.deploymentTarget ?? DEFAULT_DEPLOYMENT_TARGET,
  };
}

/**
 * @param {object} params
 * @param {string} params.xcproj
 * @param {string} params.scheme
 * @param {string} params.derived
 * @param {'auto' | 'adhoc' | 'developer-id'} params.sign
 * @param {string} [params.team]
 * @param {string} params.deploymentTarget
 * @returns {string[]}
 */
export function xcodebuildArgs({ xcproj, scheme, derived, sign, team, deploymentTarget }) {
  const args = [
    '-project',
    xcproj,
    '-scheme',
    scheme,
    '-configuration',
    'Release',
    '-derivedDataPath',
    derived,
    // The converter-generated project has no explicit target, so it inherits the
    // build machine's SDK. On a macos-latest runner that stamps the current macOS
    // into LSMinimumSystemVersion and locks the app to the newest release.
    `MACOSX_DEPLOYMENT_TARGET=${deploymentTarget}`,
  ];
  if (sign === 'adhoc') {
    args.push(
      'CODE_SIGN_STYLE=Manual',
      'CODE_SIGN_IDENTITY=-',
      'DEVELOPMENT_TEAM=',
      'PROVISIONING_PROFILE_SPECIFIER=',
    );
  } else if (sign === 'developer-id') {
    if (!team) throw new Error("safari-install: sign 'developer-id' needs a team.");
    // Notarization requires the hardened runtime and a secure timestamp. No
    // provisioning profile: the extension's sandbox entitlement doesn't need one.
    args.push(
      'CODE_SIGN_STYLE=Manual',
      'CODE_SIGN_IDENTITY=Developer ID Application',
      `DEVELOPMENT_TEAM=${team}`,
      'PROVISIONING_PROFILE_SPECIFIER=',
      'ENABLE_HARDENED_RUNTIME=YES',
      'OTHER_CODE_SIGN_FLAGS=--timestamp',
    );
  } else {
    args.push('-allowProvisioningUpdates', 'CODE_SIGN_STYLE=Automatic');
    if (team) args.push(`DEVELOPMENT_TEAM=${team}`);
  }
  args.push('build');
  return args;
}

/**
 * The SHA-1 of the team's "Developer ID Application" identity, from
 * `security find-identity -v -p codesigning`. By hash, not name: a machine can
 * hold Developer IDs of several teams, and a name prefix is then ambiguous.
 *
 * @param {string} output
 * @param {string} team
 * @returns {string | null}
 */
export function developerIdIdentity(output, team) {
  for (const line of output.split('\n')) {
    const match = line.match(
      /^\s*\d+\) ([0-9A-F]{40}) "Developer ID Application: .* \(([A-Z0-9]+)\)"$/,
    );
    if (match && match[2] === team) return match[1];
  }
  return null;
}

/**
 * `notarytool` credentials, from env only so they never land in a config file:
 * a keychain profile saved with `xcrun notarytool store-credentials` (local),
 * an Apple ID with an app-specific password, or an App Store Connect API key.
 *
 * @param {string | undefined} team the team an Apple ID notarizes for
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
export function notaryAuthArgs(team, env = process.env) {
  if (env.WXT_SAFARI_NOTARY_PROFILE) return ['--keychain-profile', env.WXT_SAFARI_NOTARY_PROFILE];
  const { WXT_SAFARI_NOTARY_APPLE_ID: appleId, WXT_SAFARI_NOTARY_PASSWORD: password } = env;
  if (appleId && password && team) {
    return ['--apple-id', appleId, '--password', password, '--team-id', team];
  }
  const { WXT_SAFARI_NOTARY_KEY: key, WXT_SAFARI_NOTARY_KEY_ID: id } = env;
  const issuer = env.WXT_SAFARI_NOTARY_ISSUER;
  if (key && id && issuer) return ['--key', key, '--key-id', id, '--issuer', issuer];
  throw new Error(
    'safari-install: notarize needs WXT_SAFARI_NOTARY_PROFILE; or WXT_SAFARI_NOTARY_APPLE_ID and WXT_SAFARI_NOTARY_PASSWORD (an app-specific password) with a team; or WXT_SAFARI_NOTARY_KEY (a .p8 path), WXT_SAFARI_NOTARY_KEY_ID and WXT_SAFARI_NOTARY_ISSUER.',
  );
}

/**
 * Bundles to re-sign without get-task-allow, innermost first: each extension in
 * Contents/PlugIns, then the app. A signature covers what it contains, so the
 * app must be signed after its extensions.
 *
 * @param {string} app path to the .app
 * @returns {string[]}
 */
export function bundlesToResign(app) {
  const plugins = join(app, 'Contents', 'PlugIns');
  /** @type {string[]} */
  let appexes = [];
  try {
    appexes = readdirSync(plugins, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.endsWith('.appex'))
      .map((e) => join(plugins, e.name));
  } catch {
    /* no PlugIns */
  }
  return [...appexes, app];
}

/**
 * Entitlements without get-task-allow. xcodebuild `build` injects it (it lets a
 * debugger attach) and so marks the binary as a development build: notarization
 * rejects it, and Safari ignores a Developer ID extension that is not notarized.
 * Turning the injection off would drop the sandbox entitlement too, which comes
 * from the same place, so it is removed by re-signing instead.
 *
 * @param {Record<string, unknown>} entitlements
 */
export function withoutGetTaskAllow(entitlements) {
  const rest = { ...entitlements };
  delete rest['com.apple.security.get-task-allow'];
  return rest;
}
