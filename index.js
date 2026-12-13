import { defineWxtModule } from 'wxt/modules';
import { execFileSync } from 'node:child_process';
import { rmSync, cpSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  LSREGISTER,
  bundlesToResign,
  developerIdIdentity,
  findApp,
  findXcodeproj,
  notaryAuthArgs,
  resolveOptions,
  withoutGetTaskAllow,
  xcodebuildArgs,
} from './lib.js';

/**
 * Runs on `build:done` for the Safari target only. Must be listed AFTER
 * wxt-module-safari-xcode so the Xcode project exists.
 *
 * @type {import('wxt').WxtModule<import('./index.d.ts').SafariInstallOptions>}
 */
export default defineWxtModule({
  name: 'safari-install',
  configKey: 'safariInstall',
  setup(wxt, options) {
    if (wxt.config.browser !== 'safari') return;

    const { sign, install, dmg, notarize, team, deploymentTarget } = resolveOptions(options);

    wxt.hook('build:done', async (wxt2) => {
      const log = wxt2.logger;
      if (process.platform !== 'darwin') {
        throw new Error('safari-install requires macOS.');
      }
      // Checked before xcodebuild, which takes minutes: a notarized build that
      // cannot be notarized should fail first, not last.
      const notaryAuth = notarize ? notaryAuthArgs(team) : [];
      if (notarize && (sign !== 'developer-id' || !dmg)) {
        throw new Error("safari-install: notarize needs sign 'developer-id' and dmg.");
      }

      const xcproj = findXcodeproj(resolve(wxt2.config.root, '.output'));
      if (!xcproj) {
        log.warn(
          'safari-install: no .xcodeproj under .output (list this module AFTER wxt-module-safari-xcode).',
        );
        return;
      }
      const projDir = dirname(xcproj);
      const appName = basename(xcproj, '.xcodeproj');
      const derived = join(projDir, 'DerivedData');

      const scheme = JSON.parse(
        execFileSync('xcodebuild', ['-list', '-project', xcproj, '-json'], { encoding: 'utf8' }),
      ).project.schemes[0];

      log.info(`safari-install: building + signing (${sign}, scheme ${scheme})`);
      execFileSync(
        'xcodebuild',
        xcodebuildArgs({ xcproj, scheme, derived, sign, team, deploymentTarget }),
        {
          stdio: 'inherit',
        },
      );

      const app = findApp(join(derived, 'Build/Products/Release'), appName);
      if (!app) {
        log.warn('safari-install: built app not found; skipping install.');
        return;
      }
      log.success(`safari-install: built ${app}`);

      /** The team's Developer ID, by hash; only looked up for `developer-id`. */
      let identity = '';
      if (sign === 'developer-id') {
        const identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
          encoding: 'utf8',
        });
        identity = developerIdIdentity(identities, /** @type {string} */ (team)) ?? '';
        if (!identity) throw new Error(`safari-install: no Developer ID Application for ${team}.`);
        const work = mkdtempSync(join(tmpdir(), 'wxt-safari-entitlements-'));
        for (const bundle of bundlesToResign(app)) {
          // prettier-ignore
          const xml = execFileSync('codesign', ['-d', '--entitlements', '-', '--xml', bundle], { encoding: 'utf8' });
          // prettier-ignore
          const current = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8' }));
          const file = join(work, `${basename(bundle)}.plist`);
          // prettier-ignore
          writeFileSync(file, execFileSync('plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: JSON.stringify(withoutGetTaskAllow(current)) }));
          // prettier-ignore
          execFileSync('codesign', ['--force', '--sign', identity, '--options', 'runtime', '--timestamp', '--entitlements', file, bundle], { stdio: 'inherit' });
        }
        rmSync(work, { recursive: true, force: true });
        log.success('safari-install: re-signed for distribution, without get-task-allow');
      }

      if (dmg) {
        const out = join(wxt2.config.root, '.output', `${appName}.dmg`);
        const stage = mkdtempSync(join(tmpdir(), 'wxt-safari-dmg-'));
        cpSync(app, join(stage, `${appName}.app`), { recursive: true });
        symlinkSync('/Applications', join(stage, 'Applications')); // drag-to-install
        rmSync(out, { force: true });
        // prettier-ignore
        execFileSync('hdiutil', ['create', '-volname', appName, '-srcfolder', stage, '-ov', '-format', 'UDZO', out], { stdio: 'inherit' });
        rmSync(stage, { recursive: true, force: true });
        log.success(`safari-install: packaged ${out}`);

        if (identity) {
          execFileSync('codesign', ['--sign', identity, '--timestamp', out], { stdio: 'inherit' });
        }
        if (notarize) {
          log.info('safari-install: notarizing (waits for Apple, usually a few minutes)');
          // prettier-ignore
          const result = JSON.parse(execFileSync('xcrun', ['notarytool', 'submit', out, ...notaryAuth, '--wait', '--output-format', 'json'], { encoding: 'utf8' }));
          if (result.status !== 'Accepted') {
            // prettier-ignore
            const notes = execFileSync('xcrun', ['notarytool', 'log', result.id, ...notaryAuth], { encoding: 'utf8' });
            throw new Error(`safari-install: notarization ${result.status}:\n${notes}`);
          }
          execFileSync('xcrun', ['stapler', 'staple', out], { stdio: 'inherit' });
          log.success(`safari-install: notarized and stapled ${out}`);
        }
      }

      if (!install) return;
      const dest = `/Applications/${appName}.app`;
      rmSync(dest, { recursive: true, force: true });
      cpSync(app, dest, { recursive: true });
      // xcodebuild registers the DerivedData copy too; drop it so Safari lists one.
      try {
        execFileSync(LSREGISTER, ['-u', app]);
      } catch {
        /* best effort */
      }
      execFileSync('open', [dest]);
      log.success(
        `safari-install: installed ${dest}. Enable it in Safari > Settings > Extensions.`,
      );
      if (sign === 'adhoc') {
        log.info('Ad-hoc build: also Safari > Develop > Allow Unsigned Extensions.');
      }
    });
  },
});
