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
import { buildLabelPdf } from './label-pdf'
import { renderLabelPrintCanvas, renderLabelStream, waitForFonts } from './label'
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
  /** True when a person has to fix something at the printer. */
  constructor(
    message: string,
    readonly needsAttention: boolean,
    /**
     * True when the bridge never answered (or has no address), so the job
     * never reached anything. Only then is printing through the browser's own
     * dialog worth offering: a printer-side error (paper, cover) would stop
     * AirPrint just the same.
     */
    readonly bridgeDown = false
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
    // A fetch that never gets a response is, in practice, one of: the Pi is
    // off, the iPad is on a different network, or the iPad does not trust the
    // bridge's certificate. Safari gives the page no way to tell them apart.
    throw new PrintError(
      '프린트 브릿지에 연결할 수 없습니다 — 라즈베리파이 전원, 같은 와이파이인지, 인증서를 확인해 주세요',
      true,
      true
    )
  }

  if (response.ok) return

  const body = await response.json().catch(() => ({}) as { error?: string })
  const message = body.error ?? `브릿지 오류 (${response.status})`
  // 409: paper/cover. 401: wrong key. 404: this iPad's printer is not on the
  // bridge any more. All need a person; a 502 (printer unreachable) may not.
  throw new PrintError(message, [401, 404, 409].includes(response.status))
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

// --- fallback: the browser's own print dialog (AirPrint) --------------------
//
// When the bridge is down the iPad can still reach the QL-820NWBc over
// AirPrint. That needs a tap on "Print" in Safari's dialog, so it is the
// fallback, not the default.
//
// We do NOT print HTML with `@page { size: …mm }`. Safari ignores that for
// AirPrint and often sends Letter, which reconfigures the Brother QL's media
// away from the label roll. Instead we build a one-page PDF whose MediaBox is
// the real tape size (e.g. 62×90 mm) and print that from a hidden iframe.
//
// It is prepared ahead of time because Safari may ignore print() that does
// not come straight from a tap: with the iframe ready, the button's click
// handler can call print() synchronously.

const SHEET_ID = 'starlight-print-sheet'

/** Render the label into a sized PDF and load it in a hidden iframe. */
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
  const pdf = buildLabelPdf({
    jpeg,
    imageWidthPx: canvas.width,
    imageHeightPx: canvas.height,
    pageWidthMm: mediaWidthMm,
    pageHeightMm: labelLengthMm,
  })

  clearBrowserPrint()
  // Copy into a plain ArrayBuffer — TS's BlobPart rejects Uint8Array<ArrayBufferLike>.
  const pdfBuffer = pdf.buffer.slice(
    pdf.byteOffset,
    pdf.byteOffset + pdf.byteLength
  ) as ArrayBuffer
  const url = URL.createObjectURL(new Blob([pdfBuffer], { type: 'application/pdf' }))
  const frame = document.createElement('iframe')
  frame.id = SHEET_ID
  frame.title = 'Label print'
  frame.src = url
  frame.setAttribute('aria-hidden', 'true')
  // Off-screen but still a real layout box — some WebKits skip print() on
  // display:none iframes. Keep the PDF blob URL on the element for cleanup.
  frame.dataset.pdfUrl = url
  frame.style.cssText =
    'position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0;border:0;pointer-events:none;'
  document.body.appendChild(frame)

  // Blob PDFs usually fire `load`; Safari sometimes skips it for
  // application/pdf iframes. Either way the frame is printable shortly after.
  await new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    frame.addEventListener('load', finish, { once: true })
    window.setTimeout(finish, 500)
  })
}

export function browserPrintReady(): boolean {
  if (typeof document === 'undefined') return false
  const frame = document.getElementById(SHEET_ID) as HTMLIFrameElement | null
  return Boolean(frame?.contentWindow)
}

/** Open the print dialog. Call it straight from a tap where possible. */
export function openBrowserPrint(): void {
  const frame = document.getElementById(SHEET_ID) as HTMLIFrameElement | null
  const target = frame?.contentWindow
  if (target) target.print()
}

/** Take the prepared label out of the page again. */
export function clearBrowserPrint(): void {
  if (typeof document === 'undefined') return
  const frame = document.getElementById(SHEET_ID) as HTMLIFrameElement | null
  const url = frame?.dataset.pdfUrl
  if (url) URL.revokeObjectURL(url)
  frame?.remove()
}
