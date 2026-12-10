// The page of a console as text for the address bar, so refresh, browser Back and bookmarks keep it. A page is
// { product, page, app, tab, ... }. A value that is not text is written as ~ and its JSON.
export function encodePlace(place) {
  const entries = Object.entries(place).filter(([, v]) => v !== undefined)
  return new URLSearchParams(entries.map(([k, v]) => [k, typeof v === 'string' && !v.startsWith('~') ? v : `~${JSON.stringify(v)}`])).toString()
}

export function decodePlace(text) {
  if (!text) return null
  try {
    const place = Object.fromEntries([...new URLSearchParams(text)].map(([k, v]) => [k, v.startsWith('~') ? JSON.parse(v.slice(1)) : v]))
    return typeof place.product === 'string' ? place : null
  } catch {
    return null
  }
}
