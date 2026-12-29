export const DYNAMIC_RULE_BASE = 100;
export const SESSION_RULE_BASE = 100_000;
export const REDIRECT_PRIORITY = 100;
export const AUTHORIZATION_PRIORITY = 1_000;

export function buildRedirectRules(sites, challengePageUrl) {
  return (sites || [])
    .filter(site => site.enabled !== false)
    .map((site, index) => ({
      id: DYNAMIC_RULE_BASE + index,
      priority: REDIRECT_PRIORITY,
      action: {
        type: 'redirect',
        redirect: {
          regexSubstitution: `${challengePageUrl}#\\0`
        }
      },
      condition: {
        requestDomains: [site.domain],
        regexFilter: '^https?://.*$',
        resourceTypes: ['main_frame']
      }
    }));
}

export function buildAuthorizationRule(tabId, domain) {
  if (!Number.isInteger(tabId) || tabId < 0) {
    throw new Error('Identifiant d’onglet invalide.');
  }
  return {
    id: SESSION_RULE_BASE + tabId,
    priority: AUTHORIZATION_PRIORITY,
    action: { type: 'allow' },
    condition: {
      tabIds: [tabId],
      requestDomains: [domain],
      resourceTypes: ['main_frame']
    }
  };
}
