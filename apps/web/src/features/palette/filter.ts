export function filterPalette<T extends { title: string; preview?: string; keywords?: string }>(
  entries: readonly T[],
  query: string,
): T[] {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    const searchable = [entry.title, entry.preview, entry.keywords]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
}
