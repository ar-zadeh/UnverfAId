// Test-only record of Clerk's English strings that print the application name. Copied from
// `@clerk/localizations` 4.28.0, `dist/en-US.mjs` (the version `@clerk/ui` 1.46 depends on), by walking the
// `enUS` object for every string that contains `{{applicationName}}`. The game loads Clerk from its CDN, so the
// package is not a project dependency; refresh this list when the Clerk UI major version changes.
// Nothing under src/ imports this file.

export const CLERK_LOCALIZATIONS_VERSION = '4.28.0';

export const CLERK_EN_US_APPLICATION_NAME: Readonly<Record<string, string>> = Object.freeze({
  'oauthConsent.clientIdentity.dynamic': '{{applicationName}} registered itself, so its name and logo are not verified.',
  'oauthConsent.redirectUriModal.subtitle': 'Make sure you trust {{applicationName}} and that this URL belongs to {{applicationName}}.',
  'oauthConsent.scopeList.privateMetadata': 'Your private metadata set by {{applicationName}}, which may include sensitive information',
  'oauthConsent.scopeList.title': 'This will allow {{applicationName}} access to:',
  'oauthConsent.subtitle': 'wants to access {{applicationName}} on behalf of {{identifier}}',
  'oauthConsent.warning': 'Make sure that you trust {{applicationName}} ({{domainAction}}). You may be sharing sensitive data with this site or app.',
  'oauthDeviceVerification.confirmation.scopeListTitle': 'This will allow {{applicationName}} access to:',
  'oauthDeviceVerification.confirmation.title': 'Allow {{applicationName}} to access your account?',
  'organizationList.subtitle': 'to continue to {{applicationName}}',
  'signIn.alternativePhoneCodeProvider.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailCode.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailCodeMfa.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailLink.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailLinkMfa.subtitle': 'to continue to {{applicationName}}',
  'signIn.phoneCode.subtitle': 'to continue to {{applicationName}}',
  'signIn.ssoBypass.code.subtitle': 'to continue to {{applicationName}}',
  'signIn.start.alternativePhoneCodeProvider.title': 'Sign in to {{applicationName}} with {{provider}}',
  'signIn.start.title': 'Sign in to {{applicationName}}',
  'signIn.start.titleCombined': 'Continue to {{applicationName}}',
  'signUp.emailLink.subtitle': 'to continue to {{applicationName}}',
  'signUp.start.alternativePhoneCodeProvider.title': 'Sign up to {{applicationName}} with {{provider}}',
});

/** Every string leaf of a nested object, as `[dotted.path, value]`. */
export function stringLeaves(node: unknown, prefix = ''): [string, string][] {
  if (typeof node !== 'object' || node === null) {
    return [];
  }
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(node)) {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (typeof value === 'string') {
      out.push([path, value]);
    } else {
      out.push(...stringLeaves(value, path));
    }
  }
  return out;
}
