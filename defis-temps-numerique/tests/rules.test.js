import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTHORIZATION_PRIORITY, buildAuthorizationRule, buildRedirectRules, REDIRECT_PRIORITY } from '../rules.js';

test('construit une redirection main_frame qui conserve l’URL initiale', () => {
  const rules = buildRedirectRules(
    [{ domain: 'youtube.com', enabled: true }, { domain: 'x.com', enabled: false }],
    'chrome-extension://abc/challenge.html'
  );
  assert.equal(rules.length, 1);
  assert.equal(rules[0].action.type, 'redirect');
  assert.equal(rules[0].action.redirect.regexSubstitution, 'chrome-extension://abc/challenge.html#\\0');
  assert.deepEqual(rules[0].condition.requestDomains, ['youtube.com']);
  assert.deepEqual(rules[0].condition.resourceTypes, ['main_frame']);
  assert.equal(rules[0].priority, REDIRECT_PRIORITY);
});

test('limite l’autorisation à l’onglet et au domaine autorisés', () => {
  const rule = buildAuthorizationRule(42, 'youtube.com');
  assert.equal(rule.action.type, 'allow');
  assert.deepEqual(rule.condition.tabIds, [42]);
  assert.deepEqual(rule.condition.requestDomains, ['youtube.com']);
  assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
  assert.ok(rule.priority > REDIRECT_PRIORITY);
  assert.equal(rule.priority, AUTHORIZATION_PRIORITY);
  assert.throws(() => buildAuthorizationRule(-1, 'youtube.com'));
});
