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
import { mmToDots, renderLabelPrintImage, renderLabelStream, waitForFonts } from './label'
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
  timezone: string
  copies?: number
}): Promise<Uint8Array> {
  await waitForFonts()
  const { stream } = renderLabelStream({
    payload: options.payload,
    label: options.label,
    timezone: options.timezone,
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
// fallback, not the default. The label goes into a hidden element that only
// the print stylesheet shows (globals.css, #starlight-print-sheet).
//
// It is prepared ahead of time because Safari may ignore window.print() that
// does not come straight from a tap: with the sheet ready, the button's click
// handler can call window.print() synchronously.

const SHEET_ID = 'starlight-print-sheet'
const PAGE_STYLE_ID = 'starlight-print-page'

/** Render the label and put it in the hidden print sheet. */
export async function prepareBrowserPrint(options: {
  payload: LabelPayload
  label: LabelSettings
  printer: PrinterSettings
  timezone: string
}): Promise<void> {
  await waitForFonts()
  const { mediaWidthMm, labelLengthMm } = options.printer
  const blob = await renderLabelPrintImage({
    payload: options.payload,
    label: options.label,
    timezone: options.timezone,
    mediaWidthMm,
    labelLengthMm,
  })

  const image = new Image()
  image.alt = ''
  image.src = URL.createObjectURL(blob)
  await image.decode().catch(() => {})

  // The image is the printable area of the tape (a few mm narrower than the
  // tape itself), at the configured label length. A hair shorter than the
  // page, so rounding never spills a blank second label.
  const { printableDots } = mediaSpec(mediaWidthMm)
  const lengthDots = Math.max(100, mmToDots(labelLengthMm))
  const heightMm = Math.max(10, (lengthDots / 300) * 25.4 - 1)
  const widthMm = (heightMm * printableDots) / lengthDots
  image.style.width = `${widthMm.toFixed(2)}mm`
  image.style.height = `${heightMm.toFixed(2)}mm`

  clearBrowserPrint()
  const sheet = document.createElement('div')
  sheet.id = SHEET_ID
  sheet.appendChild(image)
  document.body.appendChild(sheet)

  const style = document.createElement('style')
  style.id = PAGE_STYLE_ID
  style.textContent = `@page { size: ${mediaWidthMm}mm ${labelLengthMm}mm; margin: 0; }`
  document.head.appendChild(style)
}

export function browserPrintReady(): boolean {
  return typeof document !== 'undefined' && Boolean(document.getElementById(SHEET_ID))
}

/** Open the print dialog. Call it straight from a tap where possible. */
export function openBrowserPrint(): void {
  if (browserPrintReady()) window.print()
}

/** Take the prepared label out of the page again. */
export function clearBrowserPrint(): void {
  if (typeof document === 'undefined') return
  const sheet = document.getElementById(SHEET_ID)
  const image = sheet?.querySelector('img')
  if (image?.src.startsWith('blob:')) URL.revokeObjectURL(image.src)
  sheet?.remove()
  document.getElementById(PAGE_STYLE_ID)?.remove()
}
