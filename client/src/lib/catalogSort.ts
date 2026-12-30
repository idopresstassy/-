export type CatalogSortOrder = "default" | "title" | "author";

/** Keep the server's order by default and never mutate the query cache. */
export function sortCatalogBooks<T extends { title: string; author: string }>(
  books: readonly T[],
  order: CatalogSortOrder,
): T[] {
  const items = [...books];
  if (order === "title") {
    return items.sort((a, b) => a.title.localeCompare(b.title, "ko") || a.author.localeCompare(b.author, "ko"));
  }
  if (order === "author") {
    return items.sort((a, b) => a.author.localeCompare(b.author, "ko") || a.title.localeCompare(b.title, "ko"));
  }
  return items;
}
