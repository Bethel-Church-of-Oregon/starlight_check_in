/**
 * Minimal one-page PDF for AirPrint fallback on Brother QL printers.
 *
 * Safari ignores HTML `@page { size: …mm }` and often defaults to Letter.
 * A PDF MediaBox is respected — but only if it matches a size the QL's
 * AirPrint service actually advertises. Custom sizes like 62×90 are remapped
 * (often wrongly). We snap to a Brother-known size and place the label at its
 * true millimetre size inside that page so nothing is stretched.
 *
 * Brother Print Service / AirPrint sizes for QL-8xx (see Brother FAQ):
 * 17×54, 17×87, 23×23, 29×90, 38×90, 54×29, 60×86, 62×29, 62×100, …
 */

function mmToPt(mm: number): number {
  return (mm * 72) / 25.4
}

function encoder(): TextEncoder {
  return new TextEncoder()
}

/**
 * Die-cut / fixed lengths AirPrint knows for each tape width (mm).
 * Continuous "× 1 m" sizes are omitted — a metre-long page is useless for a
 * name tag; we prefer the nearest fixed length that still fits the label.
 */
const AIRPRINT_LENGTHS_MM: Record<number, number[]> = {
  17: [54, 87],
  23: [23],
  29: [42, 90],
  38: [90],
  39: [48],
  52: [29],
  54: [29],
  60: [86],
  62: [29, 100],
}

/**
 * Page size AirPrint should select for this tape + label length.
 * Prefer the shortest Brother length that is ≥ the configured label length
 * (so a 90 mm label on 62 mm tape becomes 62×100, not 62×29).
 */
export function brotherAirPrintPageMm(
  mediaWidthMm: number,
  labelLengthMm: number
): { widthMm: number; heightMm: number } {
  const lengths = AIRPRINT_LENGTHS_MM[mediaWidthMm]
  if (!lengths?.length) {
    return { widthMm: mediaWidthMm, heightMm: labelLengthMm }
  }
  const fit = lengths.filter((L) => L + 0.5 >= labelLengthMm)
  const pool = fit.length ? fit : lengths
  let best = pool[0]
  for (const L of pool) {
    if (Math.abs(L - labelLengthMm) < Math.abs(best - labelLengthMm)) best = L
  }
  // When several fit, take the shortest so we do not over-feed blank tape.
  if (fit.length) best = Math.min(...fit)
  return { widthMm: mediaWidthMm, heightMm: best }
}

/**
 * Shift (mm) so content sits with even margins inside a larger page.
 * e.g. 62×90 art on a 62×100 AirPrint page → 5 mm shift on the long axis.
 * Never scale — only translate.
 */
export function evenMarginShiftMm(pageMm: number, contentMm: number): number {
  return Math.max(0, (pageMm - contentMm) / 2)
}

/** Build a PDF: Brother-sized page, label image placed at real mm size. */
export function buildLabelPdf(options: {
  jpeg: Uint8Array
  imageWidthPx: number
  imageHeightPx: number
  pageWidthMm: number
  pageHeightMm: number
  /** Physical drawn size; defaults to the full page. */
  imageWidthMm?: number
  imageHeightMm?: number
}): Uint8Array {
  const pageW = mmToPt(options.pageWidthMm)
  const pageH = mmToPt(options.pageHeightMm)
  const contentWmm = options.imageWidthMm ?? options.pageWidthMm
  const contentHmm = options.imageHeightMm ?? options.pageHeightMm
  const imgW = mmToPt(contentWmm)
  const imgH = mmToPt(contentHmm)
  // Shift only (no scale): even left/right and leading/trailing margins when
  // AirPrint's page is larger than the designed label (62×100 vs 62×90).
  const x = mmToPt(evenMarginShiftMm(options.pageWidthMm, contentWmm))
  const y = mmToPt(evenMarginShiftMm(options.pageHeightMm, contentHmm))
  const { jpeg, imageWidthPx, imageHeightPx } = options

  const objects: Uint8Array[] = []
  const add = (body: string | Uint8Array): number => {
    objects.push(typeof body === 'string' ? encoder().encode(body) : body)
    return objects.length
  }

  const catalog = add('<< /Type /Catalog /Pages 2 0 R >>\n')
  const pages = add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\n')
  const page = add(
    `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] ` +
      `/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\n`
  )

  const contentStream = encoder().encode(
    `q\n${fmt(imgW)} 0 0 ${fmt(imgH)} ${fmt(x)} ${fmt(y)} cm\n/Im0 Do\nQ\n`
  )
  const contents = add(
    concat(
      encoder().encode(`<< /Length ${contentStream.byteLength} >>\nstream\n`),
      contentStream,
      encoder().encode('\nendstream\n')
    )
  )

  const imageDict = encoder().encode(
    `<< /Type /XObject /Subtype /Image /Width ${imageWidthPx} /Height ${imageHeightPx} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\n` +
      `stream\n`
  )
  const image = add(concat(imageDict, jpeg, encoder().encode('\nendstream\n')))

  void catalog
  void page
  void contents
  void image

  return assemblePdf(objects)
}

function fmt(n: number): string {
  return (Math.round(n * 1000) / 1000).toString()
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function assemblePdf(objects: Uint8Array[]): Uint8Array {
  const header = encoder().encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const chunks: Uint8Array[] = [header]
  const offsets: number[] = [0]
  let offset = header.byteLength

  for (let i = 0; i < objects.length; i++) {
    const objHeader = encoder().encode(`${i + 1} 0 obj\n`)
    const objEnd = encoder().encode('endobj\n')
    offsets.push(offset)
    chunks.push(objHeader, objects[i], objEnd)
    offset += objHeader.byteLength + objects[i].byteLength + objEnd.byteLength
  }

  const xrefStart = offset
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, `0000000000 65535 f \n`]
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  }
  const xref = encoder().encode(xrefLines.join(''))
  const trailer = encoder().encode(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  )
  return concat(...chunks, xref, trailer)
}
