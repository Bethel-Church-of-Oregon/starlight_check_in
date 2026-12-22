/**
 * Bethel Starlight — weekly attendance report into Google Drive.
 *
 * Runs in Google Apps Script (script.google.com), under the Google account
 * that can edit the report folder. Every Sunday at 1:30 pm Pacific time
 * (daylight saving time included: the trigger runs in America/Los_Angeles)
 * it fetches that day's report from the check-in app
 * (/api/reports/weekly), lays it out in a Google Doc, saves it as a PDF named
 * "Bethel Starlight 출석현황_2026년 12월 27일.pdf" in the folder, and deletes
 * the Doc again.
 *
 * Setup (once):
 *   1. Project Settings → Script Properties:
 *        REPORT_URL  https://<the app's address>/api/reports/weekly
 *        REPORT_KEY  the key printed by `node scripts/report-key.mjs`
 *        TEMPLATE_DOC_ID  (optional) a Google Doc with page numbers in its
 *                         footer; each report is made on a copy of it.
 *                         Apps Script cannot insert page numbers itself.
 *   2. Run `setup` (authorise when asked). It creates the weekly trigger.
 *   3. Optional: run `runNow` to make today's report straight away.
 *
 * To make a report for another Sunday, run `rerun` after setting the
 * Script Property RERUN_DATE to e.g. 2026-12-27.
 */

const FOLDER_ID = '1XQ4571kt8VgKesOl52h_m4Z3ORghBGct'
const TIMEZONE = 'America/Los_Angeles'

/** Create (or recreate) the Sunday 1:30 pm trigger. */
function setup() {
  const props = PropertiesService.getScriptProperties()
  if (!props.getProperty('REPORT_URL') || !props.getProperty('REPORT_KEY')) {
    throw new Error('Script Properties에 REPORT_URL과 REPORT_KEY를 먼저 넣어 주세요.')
  }
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() === 'weeklyReport') ScriptApp.deleteTrigger(trigger)
  }
  ScriptApp.newTrigger('weeklyReport')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(13)
    .nearMinute(30)
    .inTimezone(TIMEZONE)
    .create()
  // Touch the folder (and template) so the permission prompt covers them,
  // and fail early if this account cannot reach them.
  Logger.log('Report folder: ' + DriveApp.getFolderById(FOLDER_ID).getName())
  const template = props.getProperty('TEMPLATE_DOC_ID')
  if (template) Logger.log('Template: ' + DriveApp.getFileById(template).getName())
  Logger.log('매주 일요일 오후 1:30 (' + TIMEZONE + ')에 실행됩니다.')
}

/** What the trigger runs: today's report. */
function weeklyReport() {
  makeReport(today())
}

/** Make today's report now (for trying it out). */
function runNow() {
  makeReport(today())
}

/** Make the report for the Script Property RERUN_DATE (YYYY-MM-DD). */
function rerun() {
  const date = PropertiesService.getScriptProperties().getProperty('RERUN_DATE')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('RERUN_DATE를 2026-12-27 형식으로 넣어 주세요.')
  makeReport(date)
}

function today() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd')
}

function makeReport(date) {
  const props = PropertiesService.getScriptProperties()
  const response = UrlFetchApp.fetch(props.getProperty('REPORT_URL') + '?date=' + date, {
    headers: { 'X-Report-Key': props.getProperty('REPORT_KEY') },
    muteHttpExceptions: true,
  })
  if (response.getResponseCode() !== 200) {
    throw new Error(
      '출석 데이터를 받지 못했습니다 (' + response.getResponseCode() + '): ' +
        response.getContentText().slice(0, 300)
    )
  }
  const data = JSON.parse(response.getContentText())

  const doc = newDoc(data.fileName)
  build(doc.getBody(), data)
  doc.saveAndClose()

  const docFile = DriveApp.getFileById(doc.getId())
  const name = data.fileName + '.pdf'
  const pdf = docFile.getAs(MimeType.PDF).setName(name)
  const folder = DriveApp.getFolderById(FOLDER_ID)
  // Made again for the same Sunday: replace the old PDF rather than keep two.
  const old = folder.getFilesByName(name)
  while (old.hasNext()) old.next().setTrashed(true)
  folder.createFile(pdf)
  docFile.setTrashed(true)
  Logger.log('Saved ' + name)
}

/**
 * A fresh Doc for the report: a copy of TEMPLATE_DOC_ID when set (its footer
 * carries the page numbers, which Apps Script cannot insert), else a blank
 * Doc without page numbers.
 */
function newDoc(name) {
  const templateId = PropertiesService.getScriptProperties().getProperty('TEMPLATE_DOC_ID')
  if (!templateId) return DocumentApp.create(name)
  const copy = DriveApp.getFileById(templateId).makeCopy(name)
  const doc = DocumentApp.openById(copy.getId())
  doc.getBody().clear()
  return doc
}

// --- layout -------------------------------------------------------------------

/** Korean-friendly Google font; falls back if this Docs account lacks it. */
const FONTS = ['Noto Sans KR', 'Nanum Gothic', 'Arial']

const PURPLE = '#7B4FA0'
const PURPLE_SOFT = '#F3EDF8'
const INK = '#26262B'
const GREY = '#6F6E79'
const LINE = '#E2E0E7'
/** 1주, 2주, 3주 이상 — warmer as it gets longer. */
const ABSENCE_COLOURS = ['#C98A1B', '#D9682B', '#C8423B']
/** Names per row in a grade's grid. */
const COLUMNS = 3

let font = FONTS[0]

function build(body, data) {
  body.setMarginTop(36).setMarginBottom(36).setMarginLeft(44).setMarginRight(44)

  // Purple band: title on the left, date on the right.
  const band = body.appendTable([[data.title || ' ', data.dateLabel || ' ']])
  band.setBorderWidth(0)
  band.setColumnWidth(1, 150)
  for (let c = 0; c < 2; c++) {
    const cell = band.getCell(0, c)
    cell.setBackgroundColor(PURPLE)
    cell.setPaddingTop(14).setPaddingBottom(14).setPaddingLeft(16).setPaddingRight(16)
    cell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER)
  }
  styleCell(band.getCell(0, 0), { size: 20, bold: true, color: '#FFFFFF' })
  styleCell(band.getCell(0, 1), { size: 12, color: '#FFFFFF', align: DocumentApp.HorizontalAlignment.RIGHT })

  spacer(body)

  // Three tiles: 2부 · 3부 · 총.
  const tiles = data.services.map((s) => [s.name, s.total])
  tiles.push(['총 출석', data.totalPresent])
  const tileTable = body.appendTable([tiles.map(() => ' ')])
  tileTable.setBorderColor('#FFFFFF')
  tileTable.setBorderWidth(4)
  tiles.forEach(([label, count], i) => {
    const cell = tileTable.getCell(0, i)
    cell.setBackgroundColor(i === tiles.length - 1 ? PURPLE : PURPLE_SOFT)
    cell.setPaddingTop(8).setPaddingBottom(10)
    const light = i === tiles.length - 1
    cell.setText(label)
    styleParagraph(cell.getChild(0).asParagraph(), {
      size: 10,
      color: light ? '#FFFFFF' : GREY,
      align: DocumentApp.HorizontalAlignment.CENTER,
    })
    styleParagraph(cell.appendParagraph(count + '명'), {
      size: 22,
      bold: true,
      color: light ? '#FFFFFF' : PURPLE,
      align: DocumentApp.HorizontalAlignment.CENTER,
    })
  })

  // (1) 2부, (2) 3부.
  data.services.forEach((service, i) => {
    sectionTitle(body, '(' + (i + 1) + ') ' + service.name + ' 출석 현황')
    if (service.groups.length === 0) {
      para(body, '체크인한 아이가 없습니다.', { color: GREY })
    }
    service.groups.forEach((group) => {
      para(body, group.grade + '  -  ' + group.count + '명', { size: 11, bold: true, color: PURPLE, before: 10 })
      grid(body, group.students.map((s) => personName(s) || ' '))
    })
    para(body, '총 ' + service.total + '명', {
      size: 12,
      bold: true,
      color: INK,
      before: 8,
      align: DocumentApp.HorizontalAlignment.RIGHT,
    })
  })

  // (3) 결석자.
  sectionTitle(body, '(3) 결석자 현황')
  absentList(body, '1주 결석', data.absences.oneWeek, false, ABSENCE_COLOURS[0])
  absentList(body, '2주 연속 결석', data.absences.twoWeeks, false, ABSENCE_COLOURS[1])
  absentList(body, '3주 이상 연속 결석', data.absences.threePlus, true, ABSENCE_COLOURS[2])

  spacer(body)
  para(body, 'Bethel Starlight Check-in · 자동 생성', {
    size: 8,
    color: GREY,
    align: DocumentApp.HorizontalAlignment.CENTER,
  })

  // A new Doc starts with one empty paragraph; drop it. If Docs will not
  // allow it, a blank line at the top is harmless.
  const first = body.getChild(0)
  if (first.getType() === DocumentApp.ElementType.PARAGRAPH && first.asParagraph().getText() === '') {
    try {
      first.removeFromParent()
    } catch (e) {
      // Keep it.
    }
  }
}

/** The Korean name ("김민준"), or the English one ("Isaac Hur") without a Korean name. */
function personName(p) {
  return p.korean || p.english || p.name || ''
}

function absentList(body, title, people, showWeeks, colour) {
  para(body, title + '  -  ' + people.length + '명', { size: 11, bold: true, color: colour, before: 12 })
  if (people.length === 0) {
    para(body, '없음', { color: GREY })
    return
  }
  const header = showWeeks ? ['학년', '이름', '연속 결석'] : ['학년', '이름']
  const rows = people.map((p) => {
    const row = [p.grade || ' ', personName(p) || ' ']
    if (showWeeks) row.push(p.weeks + '주')
    return row
  })
  const t = body.appendTable([header].concat(rows))
  t.setBorderColor(LINE)
  t.setColumnWidth(0, 90)
  if (showWeeks) t.setColumnWidth(2, 80)
  for (let r = 0; r < t.getNumRows(); r++) {
    const row = t.getRow(r)
    for (let c = 0; c < row.getNumCells(); c++) {
      const cell = row.getCell(c)
      cell.setPaddingTop(4).setPaddingBottom(4).setPaddingLeft(8)
      if (r === 0) cell.setBackgroundColor(PURPLE_SOFT)
      styleCell(cell, { size: r === 0 ? 9 : 10, bold: r === 0, color: r === 0 ? GREY : INK })
    }
  }
}

/** Names in a grid, COLUMNS to a row, each in its own cell. */
function grid(body, names) {
  if (names.length === 0) return
  const rows = []
  for (let i = 0; i < names.length; i += COLUMNS) {
    const row = names.slice(i, i + COLUMNS)
    // Docs will not insert an empty string: pad with a space.
    while (row.length < COLUMNS) row.push(' ')
    rows.push(row)
  }
  const t = body.appendTable(rows)
  t.setBorderColor(LINE)
  for (let r = 0; r < t.getNumRows(); r++) {
    const row = t.getRow(r)
    for (let c = 0; c < row.getNumCells(); c++) {
      const cell = row.getCell(c)
      cell.setPaddingTop(5).setPaddingBottom(5).setPaddingLeft(8).setPaddingRight(6)
      styleCell(cell, { size: 10, color: INK })
    }
  }
}

function sectionTitle(body, title, subtitle) {
  spacer(body)
  body.appendHorizontalRule()
  para(body, title, { size: 15, bold: true, color: PURPLE, before: 6 })
  if (subtitle) para(body, subtitle, { size: 9, color: GREY, before: 0 })
}

/** A plain paragraph with every attribute set, so nothing leaks from the one before. */
function para(body, text, opts) {
  return styleParagraph(body.appendParagraph(text), opts)
}

/** A blank line (a single space: Docs will not insert an empty string). */
function spacer(body) {
  return para(body, ' ', { size: 6, before: 0 })
}

function styleParagraph(p, opts) {
  p.setHeading(DocumentApp.ParagraphHeading.NORMAL)
  p.setAlignment(opts.align || DocumentApp.HorizontalAlignment.LEFT)
  p.setSpacingBefore(opts.before === undefined ? 2 : opts.before)
  p.setSpacingAfter(2)
  if (p.getText() === '') return p
  const t = p.editAsText()
  setFont(t)
  t.setFontSize(opts.size || 11)
  t.setBold(Boolean(opts.bold))
  t.setForegroundColor(opts.color || INK)
  return p
}

function styleCell(cell, opts) {
  const p = cell.getChild(0).asParagraph()
  p.setHeading(DocumentApp.ParagraphHeading.NORMAL)
  p.setAlignment(opts.align || DocumentApp.HorizontalAlignment.LEFT)
  if (cell.getText() === '') return
  const t = cell.editAsText()
  setFont(t)
  t.setFontSize(opts.size || 11)
  t.setBold(Boolean(opts.bold))
  t.setForegroundColor(opts.color || INK)
}

/**
 * Set the report font, falling back down FONTS if Docs refuses one. Done on
 * the text itself: Docs will not let a script empty or remove a probe
 * paragraph, so the font is not tried out on one first.
 */
function setFont(text) {
  while (true) {
    try {
      text.setFontFamily(font)
      return
    } catch (e) {
      const next = FONTS[FONTS.indexOf(font) + 1]
      if (!next) return // keep Docs' default font
      font = next
    }
  }
}
