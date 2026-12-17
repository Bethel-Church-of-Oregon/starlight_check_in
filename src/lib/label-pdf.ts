/**
 * Minimal one-page PDF with a JPEG image and an exact MediaBox.
 *
 * Safari's HTML `@page { size: …mm }` is ignored for AirPrint and often
 * defaults to Letter — which reconfigures a Brother QL's loaded media.
 * A PDF whose MediaBox is the real label size (e.g. 62×90 mm) is what
 * AirPrint actually hands the printer as the page size.
 */

function mmToPt(mm: number): number {
  return (mm * 72) / 25.4
}

function encoder(): TextEncoder {
  return new TextEncoder()
}

/** Build a PDF: one page of `pageWidthMm` × `pageHeightMm`, image filling it. */
export function buildLabelPdf(options: {
  jpeg: Uint8Array
  imageWidthPx: number
  imageHeightPx: number
  pageWidthMm: number
  pageHeightMm: number
}): Uint8Array {
  const pageW = mmToPt(options.pageWidthMm)
  const pageH = mmToPt(options.pageHeightMm)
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
    `q\n${fmt(pageW)} 0 0 ${fmt(pageH)} 0 0 cm\n/Im0 Do\nQ\n`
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

  // Object numbers are fixed above (1…5); keep the writes honest if reordered.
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
  const offsets: number[] = [0] // object 0 is the free entry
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
