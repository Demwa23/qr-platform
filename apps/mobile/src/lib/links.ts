/** If `text` is a dynamic short link of this platform (…/r/<code>), return the code. */
export function shortCodeFrom(text: string, shortUrlOfAnyCode?: string | null): string | null {
  const m = /^https?:\/\/([^/]+)\/r\/([A-Za-z0-9_-]{4,32})\/?$/.exec(text.trim());
  if (!m) return null;
  if (shortUrlOfAnyCode) {
    const host = /^https?:\/\/([^/]+)\//.exec(shortUrlOfAnyCode)?.[1];
    if (host && host !== m[1]) return null;
  }
  return m[2];
}
