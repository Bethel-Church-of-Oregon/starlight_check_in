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
  // Touch the folder so the permission prompt covers it, and fail early if
  // this account cannot reach it.
  Logger.log('Report folder: ' + DriveApp.getFolderById(FOLDER_ID).getName())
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

  const doc = DocumentApp.create(data.fileName)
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

// --- layout -------------------------------------------------------------------

const GREY = '#666666'

function build(body, data) {
  body.setMarginTop(40).setMarginBottom(40).setMarginLeft(48).setMarginRight(48)

  // Title on the left, date on the right.
  const head = body.appendTable([[data.title, data.dateLabel]])
  head.setBorderWidth(0)
  styleCell(head.getCell(0, 0), { size: 20, bold: true })
  styleCell(head.getCell(0, 1), { size: 12, align: DocumentApp.HorizontalAlignment.RIGHT })

  const counts = data.services.map((s) => s.name + ' ' + s.total + '명').join(' · ')
  para(body, counts + ' · 총 ' + data.totalPresent + '명', { size: 11, color: GREY })

  // (1) 2부, (2) 3부.
  data.services.forEach((service, i) => {
    heading(body, '(' + (i + 1) + ') ' + service.name + ' 출석 현황')
    para(body, service.window + ' 체크인', { size: 10, color: GREY })
    if (service.groups.length === 0) {
      para(body, '체크인한 아이가 없습니다.', {})
    }
    service.groups.forEach((group) => {
      para(body, group.grade + ' — ' + group.count + '명', { bold: true, size: 12 })
      table(body, group.students.map((s) => [s.korean || '', s.english || '']))
    })
    para(body, '총 ' + service.total + '명', { bold: true, size: 12 })
  })

  // (3) 결석자.
  heading(body, '(3) 결석자 현황')
  absentList(body, '1주 결석', data.absences.oneWeek, false)
  absentList(body, '2주 연속 결석', data.absences.twoWeeks, false)
  absentList(body, '3주 이상 연속 결석', data.absences.threePlus, true)

  // A new Doc starts with one empty paragraph; drop it.
  const first = body.getChild(0)
  if (first.getType() === DocumentApp.ElementType.PARAGRAPH && first.asParagraph().getText() === '') {
    first.removeFromParent()
  }
}

function absentList(body, title, people, showWeeks) {
  para(body, title + ' — ' + people.length + '명', { bold: true, size: 12 })
  if (people.length === 0) {
    para(body, '없음', { color: GREY })
    return
  }
  table(
    body,
    people.map((p) => {
      const row = [p.grade, p.korean || '', p.english || '']
      if (showWeeks) row.push(p.weeks + '주')
      return row
    })
  )
}

function heading(body, text) {
  const p = body.appendParagraph(text)
  p.setHeading(DocumentApp.ParagraphHeading.HEADING2)
  p.setSpacingBefore(18)
  return p
}

/** A plain paragraph with every attribute set, so nothing leaks from the one before. */
function para(body, text, opts) {
  const p = body.appendParagraph(text)
  p.setHeading(DocumentApp.ParagraphHeading.NORMAL)
  p.setAlignment(opts.align || DocumentApp.HorizontalAlignment.LEFT)
  p.setSpacingBefore(opts.bold ? 8 : 2)
  const t = p.editAsText()
  t.setFontSize(opts.size || 11)
  t.setBold(Boolean(opts.bold))
  t.setForegroundColor(opts.color || '#000000')
  return p
}

function table(body, rows) {
  if (rows.length === 0) return
  const t = body.appendTable(rows)
  t.setBorderColor('#d9d9d9')
  for (let r = 0; r < t.getNumRows(); r++) {
    const row = t.getRow(r)
    for (let c = 0; c < row.getNumCells(); c++) styleCell(row.getCell(c), { size: 10 })
  }
}

function styleCell(cell, opts) {
  cell.setPaddingTop(2).setPaddingBottom(2)
  const p = cell.getChild(0).asParagraph()
  p.setHeading(DocumentApp.ParagraphHeading.NORMAL)
  p.setAlignment(opts.align || DocumentApp.HorizontalAlignment.LEFT)
  // An empty cell (no Korean name) has no text to style.
  if (cell.getText() === '') return
  const t = cell.editAsText()
  t.setFontSize(opts.size || 11)
  t.setBold(Boolean(opts.bold))
  t.setForegroundColor('#000000')
}
