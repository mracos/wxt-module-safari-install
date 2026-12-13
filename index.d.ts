import type { WxtModule } from 'wxt';

export interface SafariInstallOptions {
  /** Apple Developer team ID for `auto` signing. Overrides env. */
  team?: string;
  /**
   * `auto` uses `-allowProvisioningUpdates` + your team (survives Safari
   * restarts; needs your Apple ID in Xcode). `adhoc` signs locally (always
   * builds; needs Safari > Develop > Allow Unsigned Extensions).
   * `developer-id` signs for distribution outside the App Store with your
   * team's Developer ID Application certificate, hardened runtime and a secure
   * timestamp, as notarization requires; needs `team`.
   * Overridable with `WXT_SAFARI_SIGN`.
   * @default 'auto'
   */
  sign?: 'auto' | 'adhoc' | 'developer-id';
  /**
   * Copy the built app to /Applications and launch it. Off by default (a build
   * shouldn't touch /Applications); enable with `WXT_SAFARI_INSTALL=1`.
   * @default false
   */
  install?: boolean;
  /**
   * Also package the built app into `.output/<name>.dmg` (unsigned unless the
   * app is signed). Enable with `WXT_SAFARI_DMG=1`.
   * @default false
   */
  dmg?: boolean;
  /**
   * Sign the `.dmg`, notarize it with `notarytool` and staple the ticket, so
   * Gatekeeper opens the downloaded app without "Open Anyway". Needs
   * `sign: 'developer-id'` and `dmg`. Credentials come from env only:
   * `WXT_SAFARI_NOTARY_PROFILE` (a `notarytool store-credentials` profile),
   * `WXT_SAFARI_NOTARY_APPLE_ID` plus `WXT_SAFARI_NOTARY_PASSWORD` (an
   * app-specific password; notarizes for `team`), or
   * `WXT_SAFARI_NOTARY_KEY` (path to an App Store Connect API key `.p8`),
   * `WXT_SAFARI_NOTARY_KEY_ID` and `WXT_SAFARI_NOTARY_ISSUER`. Enable with
   * `WXT_SAFARI_NOTARIZE=1`.
   * @default false
   */
  notarize?: boolean;
  /**
   * Minimum macOS version stamped into the app's `LSMinimumSystemVersion`.
   * Without it the build inherits the machine's SDK, so a CI runner on the
   * newest macOS produces an app that refuses to launch anywhere else.
   * Overridable with `WXT_SAFARI_DEPLOYMENT_TARGET`.
   * @default '11.0'
   */
  deploymentTarget?: string;
}

declare const _default: WxtModule<SafariInstallOptions>;
export default _default;
