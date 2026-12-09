import type { IpynbOutputItem } from './parse'

/** A mime bundle value as text; nbformat joins multiline strings with no separator. */
export function ipynbMimeValueText(value: unknown): string {
  if (Array.isArray(value)) {
    // Why: notebook JSON is untrusted; String() throws on an item like {"toString":null}.
    return value.map((item) => (typeof item === 'string' ? item : '')).join('')
  }
  if (typeof value === 'string') {
    return value
  }
  if (value === undefined || value === null) {
    return ''
  }
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)
}

const RASTER_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export function ipynbImageDataUri(item: IpynbOutputItem): string | undefined {
  if (!RASTER_MIMES.has(item.mime)) {
    return undefined
  }
  const base64 = ipynbMimeValueText(item.value).replace(/\s/g, '')
  return base64.length <= 2 * 1024 * 1024 &&
    base64.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(base64)
    ? `data:${item.mime};base64,${base64}`
    : undefined
}
