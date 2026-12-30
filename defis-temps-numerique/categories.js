export const CATEGORIES = [
  { id: 'lecture', label: 'Lecture' },
  { id: 'etudes', label: 'Études et apprentissage sur papier' },
  { id: 'outdoor', label: 'Montagne et outdoor' },
  { id: 'mecanique', label: 'Conception mécanique et innovation' },
  { id: 'culture', label: 'Culture générale et réflexion' },
  { id: 'sport', label: 'Sport et mouvement' },
  { id: 'menage', label: 'Vie quotidienne et activités pratiques' },
  { id: 'creativite', label: 'Créativité et activités manuelles' },
  { id: 'deconnexion', label: 'Déconnexion et repos' },
  { id: 'social', label: 'Relations et vie sociale' },
  { id: 'apprentissage', label: 'Apprentissage' },
  { id: 'organisation', label: 'Organisation' },
  { id: 'curiosite', label: 'Curiosité et découverte' }
];

export function categoryLabel(categoryId) {
  return CATEGORIES.find(category => category.id === categoryId)?.label || '';
}

export function isCategoryId(value) {
  return CATEGORIES.some(category => category.id === value);
}
