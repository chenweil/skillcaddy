import { msg } from './i18n.js';

export const ENABLEMENT_SCOPES = Object.freeze(['project', 'global', 'hermes']);

export function normalizeEnablementScope(value = 'project') {
  if (!ENABLEMENT_SCOPES.includes(value)) {
    throw new Error(msg('scope.invalid', { value }));
  }
  return value;
}
