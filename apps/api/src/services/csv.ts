/** CSV for spreadsheets: quotes where needed and neutralises cells that a spreadsheet would run as formulas. */
export function toCsv(head: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => {
    const t = v instanceof Date ? v.toISOString() : String(v ?? "");
    const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Read every page of a paged list (up to a cap) for an export. */
export async function allPages<T>(fetch: (page: number) => Promise<{ items: T[] }>, cap = 50_000): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; out.length < cap; page++) {
    const r = await fetch(page);
    out.push(...r.items);
    if (r.items.length < 200) break;
  }
  return out;
}
