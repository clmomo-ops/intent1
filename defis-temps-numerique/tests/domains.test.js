import test from 'node:test';
import assert from 'node:assert/strict';
import { domainMatches, findMonitoredSite, isHttpUrl, normalizeDomain } from '../domains.js';

test('normalise les URL, domaines et sous-domaines', () => {
  assert.equal(normalizeDomain('https://www.youtube.com/watch?v=1'), 'youtube.com');
  assert.equal(normalizeDomain('www.instagram.com'), 'instagram.com');
  assert.equal(normalizeDomain('sub.example.com'), 'sub.example.com');
  assert.equal(normalizeDomain('not a domain'), '');
});

test('ne confond pas un domaine avec un suffixe malveillant', () => {
  assert.equal(domainMatches('www.youtube.com', 'youtube.com'), true);
  assert.equal(domainMatches('notyoutube.com', 'youtube.com'), false);
  assert.equal(domainMatches('youtube.com.evil.test', 'youtube.com'), false);
});

test('retrouve le site surveillé et respecte son interrupteur', () => {
  const sites = [{ domain: 'youtube.com', enabled: true }, { domain: 'x.com', enabled: false }];
  assert.equal(findMonitoredSite(sites, 'https://m.youtube.com/watch')?.domain, 'youtube.com');
  assert.equal(findMonitoredSite(sites, 'https://x.com/home'), null);
  assert.equal(findMonitoredSite(sites, 'https://example.com'), null);
});

test('accepte uniquement les URL HTTP et HTTPS', () => {
  assert.equal(isHttpUrl('https://youtube.com/watch?v=1'), true);
  assert.equal(isHttpUrl('chrome-extension://abc/challenge.html'), false);
  assert.equal(isHttpUrl('not an url'), false);
});
