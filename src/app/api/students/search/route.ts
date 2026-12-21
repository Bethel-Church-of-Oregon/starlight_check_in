import { NextRequest } from 'next/server'
import { getSql } from '@/lib/db'
import { loadSettings, sessionDateIn } from '@/lib/settings'

export const dynamic = 'force-dynamic'

/**
 * Live search behind the big box on the default screen. Matches Korean name,
 * English name and guardian name — not phone numbers: anyone at the kiosk can
 * type here, and typing a number should not turn up a family. (The roster
 * search in Settings, behind the admin code, still finds phones.)
 *
 * Each row also carries whether the child is already checked in today, so a
 * volunteer cannot accidentally hand out two name tags to the same kid — but
 * never the pickup code itself. This endpoint answers anyone at the kiosk,
 * and a code anyone can look up by typing a child's name protects nothing.
 */
export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get('q')?.trim() ?? ''
  if (raw.length === 0) return Response.json({ students: [] })

  const needle = raw.toLowerCase()

  try {
    const sql = getSql()
    const settings = await loadSettings()
    const today = sessionDateIn(settings.general.timezone)

    const students = await sql`
      select s.id, s.korean_name, s.english_name, s.grade, s.gender, s.code,
             s.guardian_name, s.allergies, s.medical_notes,
             t.checked_in_at as today_checked_in_at
      from students s
      cross join lateral (
        select lower(
          coalesce(s.korean_name, '') || ' ' ||
          coalesce(s.english_name, '') || ' ' ||
          coalesce(s.guardian_name, '')
        ) as names
      ) n
      left join lateral (
        select checked_in_at
        from check_ins c
        where c.student_id = s.id and c.session_date = ${today}::date
        order by c.checked_in_at desc
        limit 1
      ) t on true
      where s.active
        and n.names like ${'%' + needle + '%'}
      order by
        case when n.names like ${needle + '%'} then 0 else 1 end,
        coalesce(nullif(btrim(s.korean_name), ''), nullif(btrim(s.english_name), '')),
        s.english_name
      limit 25
    `
    return Response.json({ students, sessionDate: today })
  } catch (error) {
    console.error('student search failed', error)
    return Response.json({ error: 'Search failed', students: [] }, { status: 500 })
  }
}
