/**
 * The weekly attendance report (Sunday, 1:30 pm Pacific): who came to which
 * service, by grade, and who has been away for one, two, or three or more
 * Sundays in a row. Plain functions over rows the API route loads, so the
 * rules can be tested without a database.
 *
 * The PDF itself is made by a Google Apps Script (scripts/weekly-report.gs)
 * from the JSON the route returns.
 */

import { gradeRank } from './grades'

export const REPORT_TITLE = 'Bethel Starlight 출석현황'

/**
 * The two services, by the church-local time of the check-in. 2부 runs
 * 9:30–10:45, so anything up to 10:45 (an early 9:20 arrival too) is 2부;
 * from 10:46 on it is 3부 (until 1 pm, when the report is about to run).
 */
export const SERVICES = [
  { key: 'second', name: '2부 예배', window: '오전 9:30 ~ 10:45' },
  { key: 'third', name: '3부 예배', window: '오전 10:46 ~ 오후 1:00' },
] as const

export type ServiceKey = (typeof SERVICES)[number]['key']

/** `time` is "HH:MM" or "HH:MM:SS", church-local. */
export function serviceFor(time: string): ServiceKey {
  return time.slice(0, 5) <= '10:45' ? 'second' : 'third'
}

export interface ReportPerson {
  korean: string | null
  english: string | null
}

/**
 * How a child is written in the report: "김민준(Minjun Kim)"; a child with
 * only an English name is just "Audrey Sin" (no brackets), and only a Korean
 * name is just that.
 */
export function reportName(person: ReportPerson): string {
  const korean = person.korean?.trim() || null
  const english = person.english?.trim() || null
  if (korean && english) return `${korean}(${english})`
  return korean ?? english ?? ''
}

export interface GradeGroup {
  grade: string
  students: (ReportPerson & { name: string })[]
  count: number
}

const byName = (a: ReportPerson, b: ReportPerson) =>
  (a.korean ?? a.english ?? '').localeCompare(b.korean ?? b.english ?? '', 'ko') ||
  (a.english ?? '').localeCompare(b.english ?? '', 'en')

/** Kindergarten, 1st … 5th, then anything else (Teacher…) alphabetically. */
export function compareGrades(a: string, b: string): number {
  const ra = gradeRank(a)
  const rb = gradeRank(b)
  if (ra !== null && rb !== null) return ra - rb || a.localeCompare(b)
  if (ra !== null) return -1
  if (rb !== null) return 1
  return a.localeCompare(b)
}

export function groupByGrade(rows: (ReportPerson & { grade: string })[]): GradeGroup[] {
  const groups = new Map<string, ReportPerson[]>()
  for (const { grade, korean, english } of rows) {
    const list = groups.get(grade) ?? []
    list.push({ korean, english })
    groups.set(grade, list)
  }
  return [...groups.entries()]
    .sort(([a], [b]) => compareGrades(a, b))
    .map(([grade, students]) => ({
      grade,
      students: students.sort(byName).map((s) => ({ ...s, name: reportName(s) })),
      count: students.length,
    }))
}

/**
 * How many service Sundays in a row, ending with the report date, each
 * student has missed.
 *
 * - `serviceSundays`: Sundays on or before the report date on which anyone
 *   checked in at all. A Sunday with no check-ins at all (no service, or the
 *   system was not used) neither counts as an absence nor breaks a streak.
 * - Sundays before a student was registered do not count against them.
 */
export function absenceStreaks(options: {
  serviceSundays: string[]
  attended: Map<string, Set<string>>
  students: { id: string; registeredOn: string }[]
}): Map<string, number> {
  const sundays = [...options.serviceSundays].sort().reverse()
  const streaks = new Map<string, number>()
  for (const student of options.students) {
    const came = options.attended.get(student.id)
    let streak = 0
    for (const sunday of sundays) {
      if (sunday < student.registeredOn) break
      if (came?.has(sunday)) break
      streak++
    }
    streaks.set(student.id, streak)
  }
  return streaks
}

/** "2026-12-27" → "2026년 12월 27일" (zero-padded, as the file name wants). */
export function koreanDate(date: string): string {
  const [y, m, d] = date.split('-')
  return `${y}년 ${m}월 ${d}일`
}

export function reportFileName(date: string): string {
  return `${REPORT_TITLE}_${koreanDate(date)}`
}
