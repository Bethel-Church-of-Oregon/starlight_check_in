/**
 * Printing from the iPad, straight to the Raspberry Pi bridge on the LAN.
 *
 * The browser does the whole job: draw the label on a canvas, pack it into
 * raster lines, wrap them in Brother's command sequence (brother.ts is plain
 * Uint8Array code and runs fine in Safari), and POST the finished bytes to
 * the bridge. The bridge only forwards them to TCP 9100, so changing a print
 * setting never means touching the Pi.
 *
 * Browser-only — call from client components.
 */

import { assembleJob } from './brother'
import { brotherAirPrintPageMm, buildLabelPdf } from './label-pdf'
import { renderLabelPrintCanvas, renderLabelStream, waitForFonts } from './label'
import { mediaSpec } from './raster'
import type { LabelPayload, LabelSettings, PrinterSettings } from './types'

/** One of the printers the bridge drives (from its config.json). */
export interface BridgePrinter {
  id: string
  name: string
  host: string
  port: number
}

export interface BridgeStatus {
  /** The bridge answered at all. */
  bridgeReachable: boolean
  /** The bridge reached the printer. */
  printerReachable: boolean
  /** No printer-side error (paper, cover…). */
  ok: boolean
  messages: string[]
  mediaWidthMm?: number
  mediaType?: string
  printerHost?: string
  /** The printer this status is about; absent when it does not exist. */
  printer?: BridgePrinter
  /** Every printer the bridge drives, for choosing this iPad's printer. */
  printers: BridgePrinter[]
}

export class PrintError extends Error {
  constructor(
    message: string,
    /** True when a person has to fix something at the printer. */
    readonly needsAttention: boolean,
    /** True when the bridge never answered (or has no address). */
    readonly bridgeDown = false,
    /**
     * True when printing straight from the iPad over AirPrint could still get
     * the label out: the bridge is down, refused this iPad (key, printer id),
     * or could not reach the printer itself. False for paper/cover errors,
     * which would stop AirPrint just the same.
     */
    readonly airPrintMayHelp = bridgeDown
  ) {
    super(message)
  }
}

export function bridgeConfigured(printer: Pick<PrinterSettings, 'bridgeUrl'>): boolean {
  return Boolean(printer.bridgeUrl?.trim())
}

function bridgeBase(printer: Pick<PrinterSettings, 'bridgeUrl'>): string {
  return printer.bridgeUrl.trim().replace(/\/+$/, '')
}

/**
 * `path` on the bridge, aimed at one of its printers. No printer id means
 * the bridge's first printer.
 */
function bridgeUrl(
  printer: Pick<PrinterSettings, 'bridgeUrl'>,
  path: string,
  printerId?: string | null
): string {
  const query = printerId ? `?printer=${encodeURIComponent(printerId)}` : ''
  return `${bridgeBase(printer)}${path}${query}`
}

/** Render + assemble a complete Brother job for one label. */
export async function buildLabelJob(options: {
  payload: LabelPayload
  label: LabelSettings
  printer: PrinterSettings
  copies?: number
}): Promise<Uint8Array> {
  await waitForFonts()
  const { stream } = renderLabelStream({
    payload: options.payload,
    label: options.label,
    mediaWidthMm: options.printer.mediaWidthMm,
    labelLengthMm: options.printer.labelLengthMm,
    threshold: options.printer.threshold,
  })
  return assembleJob(stream, {
    mediaWidthMm: options.printer.mediaWidthMm,
    mediaType: 'continuous',
    autocut: options.printer.autocut,
    cutAtEnd: options.printer.cutAtEnd,
    feedDots: options.printer.feedDots,
    copies: options.copies ?? options.printer.copies,
    rotate180: options.printer.rotate180,
  })
}

/**
 * Send a finished job to the bridge. Resolves once the printer has taken it;
 * rejects with a PrintError whose message is fit to show a volunteer.
 */
export async function sendToBridge(
  printer: Pick<PrinterSettings, 'bridgeUrl' | 'bridgeKey'>,
  job: Uint8Array,
  label = '',
  printerId?: string | null
): Promise<void> {
  if (!bridgeConfigured(printer)) {
    throw new PrintError('프린트 브릿지 주소가 설정되지 않았습니다 (세팅 → 프린터)', true, true)
  }

  // A powered-off Pi does not refuse the connection, it just never answers,
  // and the print request below may legitimately take ~25 s (printer connect
  // + write). Ask the bridge's open health check first so a dead bridge is
  // known in a few seconds and the AirPrint button shows up quickly.
  try {
    await fetch(`${bridgeBase(printer)}/`, { cache: 'no-store', signal: AbortSignal.timeout(4000) })
  } catch {
    throw bridgeUnreachable()
  }

  let response: Response
  try {
    response = await fetch(bridgeUrl(printer, '/print', printerId), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Bridge-Key': printer.bridgeKey ?? '',
        // Header values must be ASCII; the label is only for the bridge log.
        'X-Label': encodeURIComponent(label).slice(0, 80),
      },
      body: job as BodyInit,
      signal: AbortSignal.timeout(25000),
    })
  } catch {
    throw bridgeUnreachable()
  }

  if (response.ok) return

  const body = await response.json().catch(() => ({}) as { error?: string })
  const message = body.error ?? `브릿지 오류 (${response.status})`
  // 409: paper/cover. 401: wrong key. 404: this iPad's printer is not on the
  // bridge any more. All need a person; a 502 (printer unreachable) may not.
  // Only 409 is a problem AirPrint would hit too.
  throw new PrintError(message, [401, 404, 409].includes(response.status), false, response.status !== 409)
}

/**
 * A fetch that never gets a response is, in practice, one of: the Pi is off,
 * the iPad is on a different network, or the iPad does not trust the bridge's
 * certificate. Safari gives the page no way to tell them apart.
 */
function bridgeUnreachable(): PrintError {
  return new PrintError(
    '프린트 브릿지에 연결할 수 없습니다 — 라즈베리파이 전원, 같은 와이파이인지, 인증서를 확인해 주세요',
    true,
    true
  )
}

/** Ask the bridge how the printer is doing. Never throws. */
export async function fetchBridgeStatus(
  printer: Pick<PrinterSettings, 'bridgeUrl' | 'bridgeKey'>,
  printerId?: string | null
): Promise<BridgeStatus> {
  if (!bridgeConfigured(printer)) {
    return { bridgeReachable: false, printerReachable: false, ok: false, messages: [], printers: [] }
  }
  try {
    const response = await fetch(bridgeUrl(printer, '/status', printerId), {
      headers: { 'X-Bridge-Key': printer.bridgeKey ?? '' },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    const body = await response.json()
    if (!response.ok) {
      return {
        bridgeReachable: true,
        printerReachable: false,
        ok: false,
        messages: [body.error ?? `브릿지 오류 (${response.status})`],
        printers: [],
      }
    }
    const printers: BridgePrinter[] = Array.isArray(body.printers)
      ? body.printers
      : // A 2.0 bridge: one printer, no id.
        body.printer?.host
        ? [{ id: '1', name: '프린터 1', host: body.printer.host, port: body.printer.port }]
        : []
    return {
      bridgeReachable: true,
      printerReachable: Boolean(body.reachable),
      ok: Boolean(body.ok),
      messages: body.messages ?? [],
      mediaWidthMm: body.mediaWidthMm,
      mediaType: body.mediaType,
      printerHost: body.printer?.host,
      printer: body.printer?.id ? body.printer : undefined,
      printers,
    }
  } catch {
    return {
      bridgeReachable: false,
      printerReachable: false,
      ok: false,
      messages: ['프린트 브릿지에 연결할 수 없습니다'],
      printers: [],
    }
  }
}

// --- fallback: AirPrint via a sized PDF (not the HTML page) -----------------
//
// When the bridge is down the iPad can still reach the QL over AirPrint.
//
// Do NOT print the app document (window.print / iframe.print on iOS). Safari
// then prints the whole UI with its date/URL headers and footers, ignores our
// label MediaBox, and often picks Letter / the wrong roll size.
//
// Instead we build a one-page PDF whose MediaBox is a size the QL's AirPrint
// service lists (e.g. 62×100 — there is no 62×90), place the label at true mm
// size, and hand that PDF to the system: share-sheet → Print on iPad, or open
// the PDF and print it on desktop. Call openBrowserPrint() from a tap.

const SHEET_ID = 'starlight-print-sheet'

/** Prepared PDF for the share / open-print path. */
let preparedPdf: { url: string; file: File } | null = null

function isIosClient(): boolean {
  if (typeof navigator === 'undefined') return false
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

/** Render the label into a Brother-sized PDF and keep it ready to share/print. */
export async function prepareBrowserPrint(options: {
  payload: LabelPayload
  label: LabelSettings
  printer: PrinterSettings
}): Promise<void> {
  await waitForFonts()
  const { mediaWidthMm, labelLengthMm } = options.printer
  const canvas = renderLabelPrintCanvas({
    payload: options.payload,
    label: options.label,
    mediaWidthMm,
    labelLengthMm,
  })

  const jpegBlob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('JPEG encode failed'))),
      'image/jpeg',
      0.92
    )
  )
  const jpeg = new Uint8Array(await jpegBlob.arrayBuffer())
  // Designed label stays 62×90 (tape × length). AirPrint page may be 62×100 —
  // buildLabelPdf shifts the art so left/right margins stay even (no scale).
  const { printableDots } = mediaSpec(mediaWidthMm)
  const printableWidthMm = (printableDots / 300) * 25.4
  const page = brotherAirPrintPageMm(mediaWidthMm, labelLengthMm)
  const pdf = buildLabelPdf({
    jpeg,
    imageWidthPx: canvas.width,
    imageHeightPx: canvas.height,
    pageWidthMm: page.widthMm,
    pageHeightMm: page.heightMm,
    imageWidthMm: printableWidthMm,
    imageHeightMm: labelLengthMm,
  })

  clearBrowserPrint()
  // Copy into a plain ArrayBuffer — TS's BlobPart rejects Uint8Array<ArrayBufferLike>.
  const pdfBuffer = pdf.buffer.slice(
    pdf.byteOffset,
    pdf.byteOffset + pdf.byteLength
  ) as ArrayBuffer
  const file = new File([pdfBuffer], 'starlight-label.pdf', { type: 'application/pdf' })
  const url = URL.createObjectURL(file)
  preparedPdf = { url, file }

  // Marker so browserPrintReady() stays a simple DOM check for callers.
  const marker = document.createElement('div')
  marker.id = SHEET_ID
  marker.hidden = true
  marker.dataset.pdfUrl = url
  document.body.appendChild(marker)
}

export function browserPrintReady(): boolean {
  return Boolean(preparedPdf?.file && typeof document !== 'undefined' && document.getElementById(SHEET_ID))
}

/**
 * What became of openBrowserPrint():
 * - 'shared': the share sheet finished (Print, or another action, was used)
 * - 'dismissed': the person closed the share sheet
 * - 'opened': the PDF opened in a new tab with its print dialog
 * - 'blocked': the browser refused (no fresh tap) — keep the button showing
 */
export type BrowserPrintOutcome = 'shared' | 'dismissed' | 'opened' | 'blocked'

/**
 * Hand the prepared PDF to the system print UI. Must run straight from a tap,
 * with nothing awaited before it: iOS only opens the share sheet while the
 * tap is fresh. iPad uses the share sheet (Print); elsewhere opens the PDF.
 *
 * Never navigates the app itself away: in the home-screen app there is no
 * back button, so a kiosk sent to a PDF would be stuck there.
 */
export async function openBrowserPrint(): Promise<BrowserPrintOutcome> {
  if (!preparedPdf) return 'blocked'
  const { url, file } = preparedPdf

  // iPad: share sheet → Print. Avoids printing the app chrome + Safari headers.
  if (isIosClient() && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: '이름표' })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'dismissed'
      // NotAllowedError: not from a fresh tap. Opening a window would be
      // refused for the same reason.
      return 'blocked'
    }
  }

  // Open the PDF itself (not the app page), then print — no URL header/footer.
  const viewer = window.open(url, '_blank')
  if (!viewer) return 'blocked'
  const tryPrint = () => {
    try {
      viewer.focus()
      viewer.print()
    } catch {
      /* viewer may still be loading */
    }
  }
  viewer.addEventListener('load', tryPrint)
  window.setTimeout(tryPrint, 700)
  return 'opened'
}

/** Take the prepared label out of the page again. */
export function clearBrowserPrint(): void {
  if (preparedPdf?.url) URL.revokeObjectURL(preparedPdf.url)
  preparedPdf = null
  if (typeof document === 'undefined') return
  document.getElementById(SHEET_ID)?.remove()
}
