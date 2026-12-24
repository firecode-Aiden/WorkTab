export function memberships(item) {
  return item.categoryIds ?? [item.categoryId];
}

export function addMembership(item, categoryId) {
  item.categoryIds = [...new Set([...memberships(item), categoryId])].sort();
}

export function normalizeMemberships(item) {
  const values = item.categoryIds ?? [item.categoryId];
  if (!Array.isArray(values) || !values.length || values.length > 200 ||
      values.some(value => typeof value !== "string" || !value.trim() || value.length > 100))
    throw new Error("所属分类格式不正确，请至少选择一个分类");
  const categoryIds = [...new Set(values.map(value => value.trim()))].sort();
  const categoryId = categoryIds.includes(item.categoryId) ? item.categoryId : categoryIds[0];
  return { categoryId, categoryIds };
}

export function fallbackCategory(doc, excluded) {
  const categories = doc.categories.filter(item => !item.deleted && item.id !== excluded)
    .sort((a,b) => a.order - b.order || a.id.localeCompare(b.id));
  return categories.find(item => item.id === "home") ?? categories[0];
}
