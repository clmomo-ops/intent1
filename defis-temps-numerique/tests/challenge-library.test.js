import test from 'node:test';
import assert from 'node:assert/strict';
import { getSelectableChallenges, normalizeChallengeLibrary } from '../challenge-library.js';

const challenges = [
  { id: 'a', title: 'Lire', description: 'Lire un livre', quantity: '1 page', durationMinutes: 5, categoryId: 'lecture', category: 'Lecture', active: true },
  { id: 'b', title: 'Squats', description: 'Faire des squats', quantity: '10 squats', durationMinutes: 3, categoryId: 'sport', category: 'Sport et mouvement', active: true },
  { id: 'c', title: 'Dessin', description: 'Dessiner un objet', quantity: '1 dessin', durationMinutes: 5, categoryId: 'creativite', category: 'Créativité', active: false }
];

test('le tirage exclut les défis inactifs et les catégories désactivées', () => {
  assert.deepEqual(getSelectableChallenges(challenges, { disabledCategories: [] }).map(item => item.id), ['a', 'b']);
  assert.deepEqual(getSelectableChallenges(challenges, { disabledCategories: ['sport'] }).map(item => item.id), ['a']);
});

test('la bibliothèque est validée et normalisée', () => {
  const normalized = normalizeChallengeLibrary([{ ...challenges[0], category: 'ancien libellé' }]);
  assert.equal(normalized[0].category, 'Lecture');
  assert.equal(normalized[0].active, true);
  assert.throws(() => normalizeChallengeLibrary([challenges[0], challenges[0]]), /dupliqué/);
  assert.throws(() => normalizeChallengeLibrary([{ ...challenges[0], durationMinutes: 0 }]), /durée/);
  assert.throws(() => normalizeChallengeLibrary([{ ...challenges[0], categoryId: 'inconnue' }]), /Catégorie/);
});
