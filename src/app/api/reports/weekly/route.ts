import { createHash, timingSafeEqual } from 'node:crypto'
import { NextRequest } from 'next/server'
import { getSql } from '@/lib/db'
import { hasAdminSession } from '@/lib/admin'
import { gradeRank } from '@/lib/grades'
import {
  REPORT_TITLE,
  SERVICES,
  absenceStreaks,
  compareGrades,
  groupByGrade,
  koreanDate,
  reportFileName,
  reportName,
  serviceFor,
  type ServiceKey,
} from '@/lib/report'
import { loadSettings, sessionDateIn } from '@/lib/settings'

export const dynamic = 'force-dynamic'

/**
 * The weekly attendance report as JSON, for the Google Apps Script that turns
 * it into a PDF in the church's Drive folder every Sunday at 1:30 pm Pacific
 * (scripts/weekly-report.gs).
 *
 * It lists children by name, so it needs either the report key (made with
 * scripts/report-key.mjs; only its hash is stored, in app_settings
 * 'report_key') or a signed-in admin.
 *
 * ?date=YYYY-MM-DD picks the Sunday; default is today in the church's
 * timezone. Only that day's check-ins are listed.
 */
export async function GET(request: NextRequest) {
  if (!(await authorised(request))) {
    return Response.json({ error: 'Report key required' }, { status: 401 })
  }

  const settings = await loadSettings()
  const tz = settings.general.timezone
  const asked = request.nextUrl.searchParams.get('date') ?? ''
  if (asked && !/^\d{4}-\d{2}-\d{2}$/.test(asked)) {
    return Response.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 })
  }
  const date = asked || sessionDateIn(tz)

  const sql = getSql()
  const [checkIns, sundays, students] = await Promise.all([
    sql`
      select s.id, s.korean_name, s.english_name,
             coalesce(nullif(btrim(c.grade), ''), s.grade) as grade,
             to_char(c.checked_in_at at time zone ${tz}, 'HH24:MI:SS') as local_time
      from check_ins c
      join students s on s.id = c.student_id
      where c.session_date = ${date}::date
    `.then((rows) => rows as { id: string; korean_name: string | null; english_name: string | null; grade: string; local_time: string }[]),
    // The last year of Sundays anyone checked in on, with who came. The
    // report's own day always counts, even when it is not a Sunday, so a
    // child who did not check in today is listed as absent.
    sql`
      select session_date::text as sunday, array_agg(student_id::text) as ids
      from check_ins
      where session_date <= ${date}::date
        and session_date > ${date}::date - 371
        and (extract(dow from session_date) = 0 or session_date = ${date}::date)
      group by session_date
    `.then((rows) => rows as { sunday: string; ids: string[] }[]),
    sql`
      select id::text, korean_name, english_name, grade,
             (created_at at time zone ${tz})::date::text as registered_on
      from students
      where active
    `.then((rows) => rows as { id: string; korean_name: string | null; english_name: string | null; grade: string; registered_on: string }[]),
  ])

  // (1)(2) Who came to which service, by grade.
  const services = SERVICES.map((service) => {
    const rows = checkIns
      .filter((c) => serviceFor(c.local_time) === (service.key as ServiceKey))
      .map((c) => ({ grade: c.grade, korean: c.korean_name, english: c.english_name }))
    return { ...service, groups: groupByGrade(rows), total: rows.length }
  })

  // (3) Who has been away. Only children in a real grade (not Teacher).
  const attended = new Map<string, Set<string>>()
  for (const { sunday, ids } of sundays) {
    for (const id of ids) {
      const set = attended.get(id) ?? new Set<string>()
      set.add(sunday)
      attended.set(id, set)
    }
  }
  const children = students.filter((s) => gradeRank(s.grade) !== null)
  const streaks = absenceStreaks({
    serviceSundays: sundays.map((s) => s.sunday),
    attended,
    students: children.map((s) => ({ id: s.id, registeredOn: s.registered_on })),
  })
  const absent = (test: (weeks: number) => boolean) =>
    children
      .filter((s) => test(streaks.get(s.id) ?? 0))
      .map((s) => ({
        grade: s.grade,
        korean: s.korean_name,
        english: s.english_name,
        name: reportName({ korean: s.korean_name, english: s.english_name }),
        weeks: streaks.get(s.id) ?? 0,
      }))
      .sort(
        (a, b) =>
          compareGrades(a.grade, b.grade) ||
          b.weeks - a.weeks ||
          (a.korean ?? a.english ?? '').localeCompare(b.korean ?? b.english ?? '', 'ko')
      )

  return Response.json({
    title: REPORT_TITLE,
    date,
    dateLabel: koreanDate(date),
    fileName: reportFileName(date),
    timezone: tz,
    services,
    totalPresent: checkIns.length,
    absences: {
      oneWeek: absent((w) => w === 1),
      twoWeeks: absent((w) => w === 2),
      threePlus: absent((w) => w >= 3),
    },
  })
}

async function authorised(request: NextRequest): Promise<boolean> {
  if (await hasAdminSession().catch(() => false)) return true
  const key = request.headers.get('x-report-key') ?? request.nextUrl.searchParams.get('key') ?? ''
  if (!key) return false
  const rows = (await getSql()`
    select value from app_settings where key = 'report_key'
  `) as { value: { hash?: string } }[]
  const stored = rows[0]?.value?.hash
  if (!stored) return false
  const given = createHash('sha256').update(key).digest()
  const expected = Buffer.from(stored, 'hex')
  return expected.length === given.length && timingSafeEqual(given, expected)
}
