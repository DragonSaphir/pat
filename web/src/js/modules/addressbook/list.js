// Filter before slicing so matches on later pages are never omitted.
export function filterEntries(entries, query, fields) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    const values = fields(entry).map((value) => value.toLowerCase());
    return terms.every((term) => values.some((value) => value.includes(term)));
  });
}

export function paginate(entries, requestedPage, size) {
  const pageSize = size === 'all' ? Math.max(entries.length, 1) : Number(size);
  const pages = Math.max(1, Math.ceil(entries.length / pageSize));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const offset = page * pageSize;
  const items = entries.slice(offset, offset + pageSize);
  return {
    items,
    page,
    pages,
    total: entries.length,
    first: items.length ? offset + 1 : 0,
    last: offset + items.length,
  };
}
