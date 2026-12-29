export const CATEGORIES = [
  { id: 'lecture', label: 'Lecture' },
  { id: 'culture', label: 'Culture générale' },
  { id: 'etudes', label: 'Études et exercices' },
  { id: 'apprentissage', label: 'Apprentissage' },
  { id: 'sport', label: 'Sport et mouvement' },
  { id: 'organisation', label: 'Organisation' },
  { id: 'menage', label: 'Rangement et vie quotidienne' },
  { id: 'creativite', label: 'Créativité' },
  { id: 'deconnexion', label: 'Déconnexion et repos' },
  { id: 'curiosite', label: 'Curiosité et découverte' },
  { id: 'social', label: 'Relations sociales' }
];

export function categoryLabel(categoryId) {
  return CATEGORIES.find(category => category.id === categoryId)?.label || '';
}

export function isCategoryId(value) {
  return CATEGORIES.some(category => category.id === value);
}
