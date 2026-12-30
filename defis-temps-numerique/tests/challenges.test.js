import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const challenges = JSON.parse(await readFile(new URL('../challenges.json', import.meta.url), 'utf8'));
const expectedCategories = new Set([
  'lecture', 'etudes', 'outdoor', 'mecanique', 'culture', 'sport',
  'menage', 'creativite', 'deconnexion', 'social'
]);

test('la bibliothèque contient au moins 100 défis uniques hors écran', () => {
  assert.ok(challenges.length >= 100);
  assert.equal(new Set(challenges.map(challenge => challenge.id)).size, challenges.length);
});

test('chaque défi possède les informations nécessaires au tirage', () => {
  for (const challenge of challenges) {
    assert.ok(challenge.id);
    assert.ok(challenge.title);
    assert.ok(challenge.description);
    assert.match(challenge.description, /hors écran/i);
    assert.ok(challenge.quantity);
    assert.ok(Number.isFinite(challenge.durationMinutes) && challenge.durationMinutes > 0);
    assert.ok(expectedCategories.has(challenge.categoryId));
    assert.equal(typeof challenge.category, 'string');
    assert.equal(typeof challenge.active, 'boolean');
  }
});

test('les dix catégories hors écran demandées sont représentées', () => {
  assert.deepEqual(new Set(challenges.map(challenge => challenge.categoryId)), expectedCategories);
});
