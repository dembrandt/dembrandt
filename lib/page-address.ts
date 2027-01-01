/** The address as an export may show it: a query, a fragment or a login in it can hold a secret. */
export function pageAddress(url: string): string {
  return url.replace(/[?#].*$/s, '').replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, '$1');
}
