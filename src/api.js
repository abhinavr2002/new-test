/**
 * Fetch wrapper that defaults to JSON headers and throws on HTTP errors.
 */
export async function api(path, options = {}) {
  // Spread options first so custom headers merge with—rather than overwrite—Content-Type
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  })

  // Surface response body text (or HTTP status fallback) on non-2xx responses
  if (!res.ok) throw new Error((await res.text()) || res.statusText)

  return res.json()
}
