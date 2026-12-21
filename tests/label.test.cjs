/**
 * Label bit-packing checks.
 *
 * `renderLabelStream` draws into a canvas that is `tapeDots` wide and rotates
 * the artwork 90° into it, so canvas row y maps 1:1 onto raster line y and no
 * transposing happens anywhere. That mapping — plus the 12-dot pin offset and
 * MSB-first bit order — is the easiest thing in the project to get subtly
 * wrong, and a wrong version prints a mirrored or shifted label.
 *
 * Text rendering is not exercised (no font engine in Node); the canvas is
 * stubbed so getImageData returns pixels we chose.
 */
const assert = require('node:assert')

let pass = 0
const t = (name, fn) => { fn(); console.log(`  ok  ${name}`); pass++ }

// --- canvas stub -----------------------------------------------------------
/** @param paint (x, y) => [r,g,b,a] */
/** Every fillText the label made, in order: { text, x, y, font }. */
let texts = []

function installCanvasStub(paint) {
  const created = []
  texts = []

  const makeContext = (canvas) => ({
    canvas,
    fillStyle: '', strokeStyle: '', font: '', textBaseline: '', textAlign: '', lineWidth: 0,
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    fillRect() {}, stroke() {},
    fillText(text, x, y) { texts.push({ text, x, y, font: this.font }) },
    beginPath() {}, moveTo() {}, arcTo() {}, closePath() {},
    measureText: (text) => ({ width: text.length * 10 }),
    getImageData(_x, _y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const [r, g, b, a] = paint(x, y)
          const i = (y * w + x) * 4
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a
        }
      }
      return { data, width: w, height: h }
    },
    toDataURL: () => 'data:image/png;base64,stub',
  })

  global.document = {
    createElement(tag) {
      assert.strictEqual(tag, 'canvas')
      const canvas = { width: 0, height: 0, toDataURL: () => 'data:image/png;base64,stub' }
      canvas.getContext = () => makeContext(canvas)
      created.push(canvas)
      return canvas
    },
  }
  return created
}

const PAYLOAD = {
  koreanName: '김민준',
  englishName: 'Minjun Kim',
  grade: '3rd',
  securityCode: 'H7KM',
  checkedInAt: '2026-09-08T16:32:00.000Z',
}

const LABEL = {
  showKorean: true, showEnglish: true, showGrade: true,
  showCode: true, nameScale: 1,
}

const WHITE = () => [255, 255, 255, 255]
const BLACK = [0, 0, 0, 255]

function setPins(line) {
  const pins = []
  for (let pin = 0; pin < 720; pin++) {
    if (line[pin >> 3] & (0x80 >> (pin & 7))) pins.push(pin)
  }
  return pins
}

function unpackBits(input, expectedLength) {
  const out = []
  let i = 0
  while (i < input.length && out.length < expectedLength) {
    const n = input[i++]
    if (n === 128) continue
    if (n < 128) { for (let k = 0; k <= n; k++) out.push(input[i++]) }
    else { const b = input[i++]; for (let k = 0; k < 257 - n; k++) out.push(b) }
  }
  return Uint8Array.from(out)
}

// --- tests -----------------------------------------------------------------
function load() {
  // Re-require after the stub is installed; the module reads `document` lazily
  // inside the function, but keep this explicit for clarity.
  delete require.cache[require.resolve('../.tmp-test/label.js')]
  return require('../.tmp-test/label.js')
}
const R = require('../.tmp-test/raster.js')

t('mmToDots converts at 300 dpi', () => {
  installCanvasStub(WHITE)
  const { mmToDots } = load()
  assert.strictEqual(mmToDots(25.4), 300)
  assert.strictEqual(mmToDots(90), 1063)
  assert.strictEqual(mmToDots(62), 732)
})

t('canvas is tape-width wide and label-length tall', () => {
  const created = installCanvasStub(WHITE)
  const { renderLabelStream } = load()
  const { rasterCount } = renderLabelStream({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 62, labelLengthMm: 90,
  })
  assert.strictEqual(created[0].width, 696, '696 printable dots across a 62mm roll')
  assert.strictEqual(created[0].height, 1063, '90mm of feed at 300 dpi')
  assert.strictEqual(rasterCount, 1063, 'one raster line per canvas row')
})

t('a blank canvas produces blank raster lines', () => {
  installCanvasStub(WHITE)
  const { renderLabelStream } = load()
  const { stream } = renderLabelStream({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 62, labelLengthMm: 30,
  })
  const lines = R.decodeCompressedLines(stream)
  for (const compressed of lines) {
    assert.deepStrictEqual(setPins(unpackBits(compressed, 90)), [], 'no dots set')
  }
})

// The head fires pins in the opposite order to canvas x (seen from the output
// side), so canvas x = 0 is the last printable pin. Confirmed on paper: the
// straight x -> pin mapping printed mirrored labels.
t('canvas pixel (0,0) lands on the last printable pin (707) of raster line 0', () => {
  installCanvasStub((x, y) => (x === 0 && y === 0 ? BLACK : WHITE()))
  const { renderLabelStream } = load()
  const { stream } = renderLabelStream({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 62, labelLengthMm: 30,
  })
  const lines = R.decodeCompressedLines(stream).map((c) => unpackBits(c, 90))
  assert.deepStrictEqual(setPins(lines[0]), [707], 'right dead zone is 12 pins wide')
  assert.deepStrictEqual(setPins(lines[1]), [], 'only the first line is marked')
})

t('the far corner lands on the first printable pin (12) of the last line', () => {
  const lengthDots = Math.round((30 / 25.4) * 300) // 354
  installCanvasStub((x, y) => (x === 695 && y === lengthDots - 1 ? BLACK : WHITE()))
  const { renderLabelStream } = load()
  const { stream } = renderLabelStream({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 62, labelLengthMm: 30,
  })
  const lines = R.decodeCompressedLines(stream).map((c) => unpackBits(c, 90))
  assert.strictEqual(lines.length, lengthDots)
  assert.deepStrictEqual(setPins(lines[lengthDots - 1]), [12], 'left dead zone is also 12 pins')
})

t('every canvas row maps to its own raster line, in order', () => {
  // A diagonal: pixel (y, y) black. Line y must have exactly pin 707-y set.
  installCanvasStub((x, y) => (x === y ? BLACK : WHITE()))
  const { renderLabelStream } = load()
  const { stream } = renderLabelStream({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 62, labelLengthMm: 20,
  })
  const lines = R.decodeCompressedLines(stream).map((c) => unpackBits(c, 90))
  lines.forEach((line, y) => {
    assert.deepStrictEqual(setPins(line), [707 - y], `raster line ${y}`)
  })
})

t('threshold decides what counts as black', () => {
  const grey = (v) => [v, v, v, 255]
  for (const [value, threshold, expectBlack] of [
    [100, 160, true],
    [200, 160, false],
    [200, 240, true],
    [159, 160, true],
    [160, 160, false],
  ]) {
    installCanvasStub((x, y) => (x === 0 && y === 0 ? grey(value) : WHITE()))
    const { renderLabelStream } = load()
    const { stream } = renderLabelStream({
      payload: PAYLOAD, label: LABEL,
      mediaWidthMm: 62, labelLengthMm: 20, threshold,
    })
    const first = unpackBits(R.decodeCompressedLines(stream)[0], 90)
    assert.strictEqual(
      setPins(first).length === 1,
      expectBlack,
      `grey ${value} at threshold ${threshold}`
    )
  }
})

t('transparent pixels read as paper, not as ink', () => {
  // A zero-alpha black pixel is unpainted canvas; it must not print.
  installCanvasStub((x, y) => (x === 0 && y === 0 ? [0, 0, 0, 0] : WHITE()))
  const { renderLabelStream } = load()
  const { stream } = renderLabelStream({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 62, labelLengthMm: 20,
  })
  assert.deepStrictEqual(setPins(unpackBits(R.decodeCompressedLines(stream)[0], 90)), [])
})

t('narrower tape shifts the artwork to its own pin window', () => {
  installCanvasStub((x, y) => (x === 0 && y === 0 ? BLACK : WHITE()))
  const { renderLabelStream } = load()
  const { stream } = renderLabelStream({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 29, labelLengthMm: 20,
  })
  const first = unpackBits(R.decodeCompressedLines(stream)[0], 90)
  assert.deepStrictEqual(setPins(first), [207 + 305], '29mm tape: pins 207..512')
})

t('renderLabelPreview returns a data URL in readable orientation', () => {
  const created = installCanvasStub(WHITE)
  const { renderLabelPreview } = load()
  const url = renderLabelPreview({
    payload: PAYLOAD, label: LABEL,
    mediaWidthMm: 62, labelLengthMm: 90, cssWidth: 760,
  })
  assert.ok(url.startsWith('data:image/png'), 'produces an image')
  // Readable orientation: wider than tall, unlike the print canvas.
  assert.ok(created[0].width > created[0].height, 'preview is landscape')
})

// --- layout (the Planning Center design) -----------------------------------
/** Draw a readable 573 × 336 label (the design's own units) and return its text. */
function drawn(payload, label = LABEL) {
  installCanvasStub(WHITE)
  const { drawLabel } = load()
  const ctx = document.createElement('canvas').getContext('2d')
  drawLabel(ctx, 573, 336, payload, label)
  return texts
}
const px = (t) => Number(/ (\d+(?:\.\d+)?)px /.exec(t.font)[1])

t('Korean name on the big first line, English name on the second', () => {
  const out = drawn(PAYLOAD)
  const first = out.find((t) => t.text === '김민준')
  const second = out.find((t) => t.text === 'Minjun Kim')
  assert.ok(first && second)
  assert.strictEqual(first.y, 81, 'first line baseline')
  assert.strictEqual(second.y, 125, 'second line baseline')
  assert.ok(px(first) > px(second), 'first line is the bigger one')
  assert.match(first.font, /^700 /)
})

t('a Korean name of three or more words prints only its first two', () => {
  const texts = (koreanName) => drawn({ ...PAYLOAD, koreanName }).map((t) => t.text)
  const out = texts('제이든 양 데이비스')
  assert.ok(out.includes('제이든 양'), 'first two words')
  assert.ok(!out.some((t) => t.includes('데이비스')), 'the third word is dropped')
  assert.ok(texts('마쥬크 해나').includes('마쥬크 해나'), 'two words: as they are')
  assert.ok(texts('김민준').includes('김민준'), 'one word: as it is')
  assert.ok(texts('  제이든   양  데이비스 ').includes('제이든 양'), 'extra spaces do not count as words')
})

t('English names are never cut, only the Korean one', () => {
  const both = drawn({ ...PAYLOAD, koreanName: '제이든 양 데이비스', englishName: 'Jayden Yang Davis' }).map((t) => t.text)
  assert.ok(both.includes('Jayden Yang Davis'), 'the English line under a Korean name stays whole')
  const englishOnly = drawn({
    ...PAYLOAD,
    koreanName: null,
    englishName: 'Mary Anne Grace Smith Lee',
    englishFirstName: 'Mary Anne Grace',
    englishLastName: 'Smith Lee',
  }).map((t) => t.text)
  assert.ok(englishOnly.includes('Mary Anne Grace'), 'a three-word English first name stays whole')
  assert.ok(englishOnly.includes('Smith Lee'), 'and so does the last name')
})

t('a long name shrinks the first line from the top, not towards the line below', () => {
  const long = '가'.repeat(40) // wider than the first line at any size in the stub
  const out = drawn({ ...PAYLOAD, koreanName: long })
  const first = out.find((t) => t.text === long)
  const size = px(first)
  assert.ok(size < 64, 'shrunk')
  assert.ok(first.y < 81, 'baseline moves up')
  // The stub has no glyph metrics, so the code assumes ascent = 0.75 × size:
  // the top of the letters stays where a full-size (64px) line has it.
  assert.ok(Math.abs((first.y - 0.75 * size) - (81 - 0.75 * 64)) < 0.01, 'top kept')
  const second = out.find((t) => t.text === PAYLOAD.englishName)
  assert.strictEqual(second.y, 125, 'the second line does not move')
})

t('no Korean name: the separately entered first and last name are used as they are', () => {
  const out = drawn({
    ...PAYLOAD,
    koreanName: null,
    englishName: 'Maria De Leon',
    englishFirstName: 'Maria',
    englishLastName: 'De Leon',
  })
  const names = out.filter((t) => t.y === 81 || t.y === 125)
  assert.deepStrictEqual(names.map((t) => [t.text, t.y]), [['Maria', 81], ['De Leon', 125]])
})

t('with a Korean name, the second line is the whole English name', () => {
  const out = drawn({ ...PAYLOAD, englishFirstName: 'Minjun', englishLastName: 'Kim' })
  assert.ok(out.some((t) => t.text === 'Minjun Kim' && t.y === 125))
})

t('no Korean name and no parts (registered before): the whole name is split', () => {
  const out = drawn({ ...PAYLOAD, koreanName: null })
  const names = out.filter((t) => t.y === 81 || t.y === 125)
  assert.deepStrictEqual(names.map((t) => [t.text, t.y]), [['Minjun', 81], ['Kim', 125]])
})

t('a one-word English name (and no Korean one) fills only the first line', () => {
  const out = drawn({ ...PAYLOAD, koreanName: null, englishName: 'Minjun' })
  const names = out.filter((t) => t.y === 81 || t.y === 125)
  assert.deepStrictEqual(names.map((t) => [t.text, t.y]), [['Minjun', 81]])
})

t('splitEnglishName: last word is the surname, a suffix stays with it', () => {
  const { splitEnglishName } = require('../.tmp-test/names.js')
  assert.deepStrictEqual(splitEnglishName('Minjun Kim'), ['Minjun', 'Kim'])
  assert.deepStrictEqual(splitEnglishName('  Mary   Anne Smith '), ['Mary Anne', 'Smith'])
  assert.deepStrictEqual(splitEnglishName('John Smith Jr.'), ['John', 'Smith Jr.'])
  assert.deepStrictEqual(splitEnglishName('Henry Ford III'), ['Henry', 'Ford III'])
  assert.deepStrictEqual(splitEnglishName('Jr'), ['Jr', null])
  assert.deepStrictEqual(splitEnglishName('Grace'), ['Grace', null])
})

t('joinEnglishName: "First Last", skipping empty parts', () => {
  const { joinEnglishName } = require('../.tmp-test/names.js')
  assert.strictEqual(joinEnglishName('Maria', 'De Leon'), 'Maria De Leon')
  assert.strictEqual(joinEnglishName(' Grace ', null), 'Grace')
  assert.strictEqual(joinEnglishName('', '  Kim'), 'Kim')
  assert.strictEqual(joinEnglishName(null, ''), null)
})

t('grade and code are drawn; no date or time', () => {
  const out = drawn(PAYLOAD)
  const grade = out.find((t) => t.text === '3rd')
  assert.ok(grade, 'grade')
  assert.strictEqual(grade.y, 200)
  assert.match(grade.font, /^400 /)
  assert.ok(out.some((t) => t.text === 'H7KM'), 'pickup code')
  assert.strictEqual(out.length, 4, 'names, code and grade only')
})

t('switched-off parts are left out', () => {
  const out = drawn(PAYLOAD, { ...LABEL, showGrade: false, showCode: false, showEnglish: false })
  assert.deepStrictEqual(out.map((t) => t.text), ['김민준'])
})

console.log(`\n${pass} checks passed`)
