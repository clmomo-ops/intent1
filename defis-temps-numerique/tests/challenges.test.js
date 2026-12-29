import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const challenges = JSON.parse(await readFile(new URL('../challenges.json', import.meta.url), 'utf8'));
const expectedCategories = new Set([
  'lecture', 'culture', 'etudes', 'apprentissage', 'sport', 'organisation',
  'menage', 'creativite', 'deconnexion', 'curiosite', 'social'
]);

test('la bibliothèque contient au moins 150 défis uniques', () => {
  assert.ok(challenges.length >= 150);
  assert.equal(new Set(challenges.map(challenge => challenge.id)).size, challenges.length);
});

test('chaque défi possède les informations nécessaires au tirage', () => {
  for (const challenge of challenges) {
    assert.ok(challenge.id);
    assert.ok(challenge.title);
    assert.ok(challenge.description);
    assert.ok(challenge.quantity);
    assert.ok(Number.isFinite(challenge.durationMinutes) && challenge.durationMinutes > 0);
    assert.ok(expectedCategories.has(challenge.categoryId));
    assert.equal(typeof challenge.category, 'string');
    assert.equal(typeof challenge.active, 'boolean');
  }
});

test('les onze catégories demandées sont représentées', () => {
  assert.deepEqual(new Set(challenges.map(challenge => challenge.categoryId)), expectedCategories);
});
