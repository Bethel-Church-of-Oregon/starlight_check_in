/**
 * Client-side label rendering.
 *
 * The label is drawn on a canvas in the browser rather than on the server for
 * one specific reason: Hangul. Safari on the iPad has Apple SD Gothic Neo and
 * renders Korean names beautifully with no font files to ship, whereas the
 * printer's resident fonts are Latin-only and server-side rasterising would
 * mean bundling a CJK font and a text shaper into a serverless function.
 *
 * Everything here is browser-only — call it from a client component.
 */

import { labelKoreanName, splitEnglishName } from './names'
import { encodeCompressedLines, mediaSpec } from './raster'
import type { LabelPayload, LabelSettings } from './types'

const DPI = 300
const MM_PER_INCH = 25.4

export function mmToDots(mm: number): number {
  return Math.round((mm / MM_PER_INCH) * DPI)
}

/**
 * Lato, the face of the Planning Center label this copies. It is bundled by
 * next/font (app/layout.tsx), which exposes its generated family name as
 * --font-lato. Hangul is not in Lato, so Korean names fall through to the
 * iPad's Apple SD Gothic Neo glyph by glyph.
 */
function fontStack(): string {
  let lato = ''
  try {
    lato = getComputedStyle(document.documentElement).getPropertyValue('--font-lato').trim()
  } catch {
    /* no DOM (tests) */
  }
  return `${lato || 'Lato'}, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif`
}

// --- layout -----------------------------------------------------------------
//
// Measured off the Planning Center design (a 573 × 336 px screenshot of the
// whole label). Everything scales with the tape width; things on the left are
// placed from the left edge, the code box from the right edge and the logo
// from the centre, so a label length other than ~100 mm still lays out sanely.

const REF_W = 573
const REF_H = 336

const LAYOUT = {
  /** Korean name; without one, the English first name. */
  first: { left: 38, baseline: 81, size: 64, weight: 700 },
  /** English name under a Korean one; without one, the English last name. */
  second: { left: 47, baseline: 125, size: 40, weight: 700 },
  grade: { left: 50, baseline: 200, size: 39, weight: 400 },
  code: { left: 390, top: 25, width: 161, height: 62, size: 54, weight: 400, padding: 2 },
  /** Space kept between the first line and the code box. */
  codeGap: 12,
  rule: { left: 32, right: 545, top: 150, height: 3 },
  logo: { left: 189, top: 259, width: 213, height: 40 },
  right: 545,
} as const

const LOGO_SRC = '/label/logo.png'
let logo: HTMLImageElement | null = null
let logoLoading: Promise<void> | null = null

function loadLogo(): Promise<void> {
  if (logo) return Promise.resolve()
  logoLoading ??= new Promise<void>((resolve) => {
    const image = new Image()
    image.onload = () => {
      logo = image
      resolve()
    }
    image.onerror = () => {
      logoLoading = null // try again next label
      resolve()
    }
    image.src = LOGO_SRC
  })
  return logoLoading
}

/**
 * Draws the label in *readable* orientation: `w` runs along the reading
 * direction, `h` across the tape. Used both for printing (via a rotated
 * transform) and for the on-screen preview on the Settings screen.
 */
export function drawLabel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  payload: LabelPayload,
  settings: LabelSettings
): void {
  const s = h / REF_H
  const fromLeft = (x: number) => x * s
  const fromRight = (x: number) => w - (REF_W - x) * s
  const fromCentre = (x: number) => w / 2 + (x - REF_W / 2) * s
  const stack = fontStack()
  const scale = clamp(settings.nameScale || 1, 0.6, 1.6)

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#000000'
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'

  /**
   * Text whose ink starts at `left` (ref units), shrunk to end by `maxRight`
   * (px). A shrunk line normally keeps its baseline; with `keepTop` it keeps
   * the top of its letters where the full-size line would have them instead,
   * so a long name hangs from the top rather than sinking towards the line
   * below.
   */
  const line = (
    text: string,
    spec: { left: number; baseline: number; size: number; weight: number },
    maxRight: number,
    sizeScale = 1,
    keepTop = false
  ) => {
    const left = fromLeft(spec.left)
    const full = spec.size * s * sizeScale
    const size = fitFontSize(ctx, text, maxRight - left, full, spec.weight, stack)
    ctx.font = `${spec.weight} ${size}px ${stack}`
    const metrics = ctx.measureText(text)
    // Place the ink, not the advance box, where the design has it.
    const inset = metrics.actualBoundingBoxLeft ?? 0
    let baseline = spec.baseline * s
    if (keepTop && size < full) {
      // Glyphs scale with the font size, so at full size this text's top
      // would sit ascent × full/size above the baseline.
      const ascent = metrics.actualBoundingBoxAscent ?? size * 0.75
      baseline -= ascent * (full / size - 1)
    }
    ctx.fillText(text, left + inset, baseline)
  }

  const korean = settings.showKorean ? clean(payload.koreanName) : null
  const english = settings.showEnglish ? clean(payload.englishName) : null
  let first: string | null
  let second: string | null
  if (korean) {
    first = labelKoreanName(korean)
    second = english
  } else if (english) {
    // As on the Planning Center label: first name big, last name below.
    const firstName = clean(payload.englishFirstName)
    const lastName = clean(payload.englishLastName)
    ;[first, second] =
      firstName || lastName
        ? [firstName ?? lastName, firstName ? lastName : null]
        : splitEnglishName(english) // registered before first/last were separate
  } else {
    first = second = null
  }

  // ---- pickup code: white on a black box, top right -------------------------
  let firstRight = fromRight(LAYOUT.right)
  const code = settings.showCode ? clean(payload.securityCode) : null
  if (code) {
    const spec = LAYOUT.code
    const x = fromRight(spec.left)
    const y = spec.top * s
    const bw = spec.width * s
    const bh = spec.height * s
    ctx.fillRect(x, y, bw, bh)

    const size = fitFontSize(ctx, code, bw - 2 * spec.padding * s, spec.size * s, spec.weight, stack)
    ctx.font = `${spec.weight} ${size}px ${stack}`
    // Centre the capitals in the box. Measured on "H", not on the code, so a
    // code with a Q (its tail dips below the line) sits at the same height.
    const capHeight = ctx.measureText('H').actualBoundingBoxAscent ?? size * 0.72
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.fillText(code, x + bw / 2, y + bh / 2 + capHeight / 2)
    ctx.textAlign = 'left'
    ctx.fillStyle = '#000000'

    firstRight = x - LAYOUT.codeGap * s
  }

  // ---- names -----------------------------------------------------------------
  // The big first line hangs from the top when a long name shrinks it.
  if (first) line(first, LAYOUT.first, firstRight, scale, true)
  if (second) line(second, LAYOUT.second, fromRight(LAYOUT.right), scale)

  // ---- rule, grade, logo -------------------------------------------------------
  const rule = LAYOUT.rule
  ctx.fillRect(fromLeft(rule.left), rule.top * s, fromRight(rule.right) - fromLeft(rule.left), rule.height * s)

  const grade = settings.showGrade ? clean(payload.grade) : null
  if (grade) line(grade, LAYOUT.grade, fromRight(LAYOUT.right))

  if (logo && logo.naturalWidth > 0 && logo.naturalHeight > 0) {
    // Fit inside the design's logo box without stretching, centred in it, so
    // any replacement logo (public/label/logo.png) drops straight in.
    const spec = LAYOUT.logo
    const boxW = spec.width * s
    const boxH = spec.height * s
    const fit = Math.min(boxW / logo.naturalWidth, boxH / logo.naturalHeight)
    const dw = logo.naturalWidth * fit
    const dh = logo.naturalHeight * fit
    ctx.drawImage(logo, fromCentre(spec.left) + (boxW - dw) / 2, spec.top * s + (boxH - dh) / 2, dw, dh)
  }
}

/**
 * Renders the label and packs it into the length-prefixed PackBits raster
 * stream that `assembleJob` (brother.ts) wraps into a Brother print job.
 *
 * The canvas is `tapeDots` wide and `lengthDots` tall, and the drawing is
 * rotated 90° into it, so every canvas row is already exactly one raster line
 * for the print head. No transposing anywhere.
 */
export function renderLabelStream(options: {
  payload: LabelPayload
  label: LabelSettings
  mediaWidthMm: number
  labelLengthMm: number
  threshold?: number
}): { stream: Uint8Array; rasterCount: number } {
  const { printableDots, offsetDots } = mediaSpec(options.mediaWidthMm)
  const threshold = options.threshold ?? 160

  const { canvas, ctx } = drawTapeCanvas(options, true)
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const bytesPerLine = 90
  const lines: Uint8Array[] = []

  for (let y = 0; y < canvas.height; y++) {
    const line = new Uint8Array(bytesPerLine)
    const rowStart = y * canvas.width * 4
    for (let x = 0; x < canvas.width; x++) {
      const i = rowStart + x * 4
      const alpha = data[i + 3]
      // Composite against white so unpainted (transparent) pixels read as paper.
      const luminance =
        alpha === 0
          ? 255
          : ((data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) * alpha +
              255 * (255 - alpha)) /
            255
      if (luminance < threshold) {
        // The head fires its pins in the opposite order to canvas x, seen
        // from the output side: x = 0 on the canvas is the *last* printable
        // pin. Mapping x straight onto pins printed every label mirrored
        // (brother_ql flips its image left-right for the same reason).
        const pin = offsetDots + (printableDots - 1 - x)
        line[pin >> 3] |= 0x80 >> (pin & 7)
      }
    }
    lines.push(line)
  }

  return { stream: encodeCompressedLines(lines), rasterCount: lines.length }
}

/**
 * Label as it lies on the tape (tape width across, label length down). Same
 * pixels as the raster job, minus the black/white threshold — the AirPrint
 * driver does its own dithering.
 */
export function renderLabelPrintCanvas(options: {
  payload: LabelPayload
  label: LabelSettings
  mediaWidthMm: number
  labelLengthMm: number
}): HTMLCanvasElement {
  return drawTapeCanvas(options, false).canvas
}

/** PNG of {@link renderLabelPrintCanvas}, for callers that want a blob. */
export function renderLabelPrintImage(options: {
  payload: LabelPayload
  label: LabelSettings
  mediaWidthMm: number
  labelLengthMm: number
}): Promise<Blob> {
  const canvas = renderLabelPrintCanvas(options)
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/png')
  )
}

/**
 * A canvas `printableDots` wide and `lengthDots` tall with the label drawn
 * rotated 90° into it, so every canvas row is one line across the tape.
 */
function drawTapeCanvas(
  options: {
    payload: LabelPayload
    label: LabelSettings
    mediaWidthMm: number
    labelLengthMm: number
  },
  willReadFrequently: boolean
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const { printableDots } = mediaSpec(options.mediaWidthMm)
  const lengthDots = Math.max(100, mmToDots(options.labelLengthMm))

  const canvas = document.createElement('canvas')
  canvas.width = printableDots
  canvas.height = lengthDots

  const ctx = canvas.getContext('2d', { willReadFrequently })
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  // (u, v) in readable coordinates lands at (tapeDots - v, u) on the canvas:
  // a true 90° rotation, so nothing comes out mirrored.
  ctx.save()
  ctx.translate(printableDots, 0)
  ctx.rotate(Math.PI / 2)
  drawLabel(ctx, lengthDots, printableDots, options.payload, options.label)
  ctx.restore()

  return { canvas, ctx }
}

/** Data URL of the label in readable orientation, for on-screen previews. */
export function renderLabelPreview(options: {
  payload: LabelPayload
  label: LabelSettings
  mediaWidthMm: number
  labelLengthMm: number
  cssWidth?: number
}): string {
  const { printableDots } = mediaSpec(options.mediaWidthMm)
  const lengthDots = Math.max(100, mmToDots(options.labelLengthMm))
  const targetWidth = options.cssWidth ?? 720
  const scale = targetWidth / lengthDots

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(lengthDots * scale)
  canvas.height = Math.round(printableDots * scale)

  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.scale(scale, scale)
  drawLabel(ctx, lengthDots, printableDots, options.payload, options.label)
  return canvas.toDataURL('image/png')
}

/**
 * Load what a label is drawn with — Lato (regular and bold) and the logo —
 * so the first label of the day is not drawn in a fallback font or without
 * its logo. A canvas does not wait for web fonts by itself.
 */
export async function waitForFonts(): Promise<void> {
  if (typeof document === 'undefined') return
  try {
    const fonts = (document as Document & { fonts: FontFaceSet }).fonts
    const stack = fontStack()
    await Promise.all([
      fonts.load(`400 40px ${stack}`, 'Grade 0123'),
      fonts.load(`700 40px ${stack}`, 'Name'),
      loadLogo(),
    ])
  } catch {
    /* not fatal: the label still prints, in a fallback face */
  }
}

// --- helpers ---------------------------------------------------------------

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  weight: number,
  stack: string
): number {
  let size = startSize
  const min = Math.max(16, Math.round(startSize * 0.35))
  while (size > min) {
    ctx.font = `${weight} ${size}px ${stack}`
    if (ctx.measureText(text).width <= maxWidth) break
    size -= Math.max(2, Math.round(size * 0.04))
  }
  return size
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n))
}
