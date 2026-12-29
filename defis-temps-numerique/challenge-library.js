import { categoryLabel, isCategoryId } from './categories.js';

export function getSelectableChallenges(challenges, settings) {
  const disabledCategories = new Set(settings?.disabledCategories || []);
  return (challenges || []).filter(challenge =>
    challenge.active !== false && !disabledCategories.has(challenge.categoryId)
  );
}

export function normalizeChallengeLibrary(input) {
  if (!Array.isArray(input) || input.length > 500) {
    throw new Error('La bibliothèque doit contenir entre 0 et 500 défis.');
  }
  const ids = new Set();
  return input.map((item, index) => {
    const id = String(item?.id || `custom-${crypto.randomUUID()}`);
    if (ids.has(id)) throw new Error(`Identifiant de défi dupliqué : ${id}`);
    ids.add(id);
    const title = String(item?.title || '').trim();
    const description = String(item?.description || '').trim();
    const quantity = String(item?.quantity || '').trim();
    const durationMinutes = Number(item?.durationMinutes);
    const categoryId = String(item?.categoryId || '');
    if (!title || !description || !quantity) {
      throw new Error(`Le défi ${index + 1} doit avoir un titre, une description et une quantité.`);
    }
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) {
      throw new Error(`La durée du défi « ${title} » est invalide.`);
    }
    if (!isCategoryId(categoryId)) throw new Error(`Catégorie invalide pour « ${title} ».`);
    return {
      id,
      title,
      description,
      quantity,
      durationMinutes,
      category: categoryLabel(categoryId),
      categoryId,
      active: item?.active !== false
    };
  });
}
