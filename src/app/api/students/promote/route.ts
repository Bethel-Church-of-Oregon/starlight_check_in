import { NextRequest } from 'next/server'
import { getSql } from '@/lib/db'
import { hasAdminSession } from '@/lib/admin'
import { loadSettings } from '@/lib/settings'

export const dynamic = 'force-dynamic'

/**
 * Moving up a grade, once a year: every active student whose grade is on the
 * grade list (Settings → 일반) goes to the next one. The last grade can
 * "graduate" — made inactive, not deleted, so attendance history stays.
 * Check-ins keep the grade they were made with, so old reports do not change.
 *
 * Each run is remembered in app_settings 'last_promotion' so it can be undone,
 * and so a second run in the same year needs an explicit "yes, again".
 */

const LAST_KEY = 'last_promotion'
/** A promotion closer than this to the last one asks to be confirmed. */
const RECENT_DAYS = 180

interface LastPromotion {
  at: string
  graduate: boolean
  /** Who moved: id, grade before, grade after, and whether they graduated. */
  changes: { id: string; from: string; to: string; graduated: boolean }[]
}

async function guard(): Promise<Response | null> {
  if (!(await hasAdminSession())) {
    return Response.json({ error: 'Admin session required' }, { status: 401 })
  }
  return null
}

async function lastPromotion(): Promise<LastPromotion | null> {
  const rows = (await getSql()`
    select value from app_settings where key = ${LAST_KEY}
  `) as { value: LastPromotion }[]
  return rows[0]?.value ?? null
}

function summary(last: LastPromotion | null) {
  if (!last) return null
  const days = Math.floor((Date.now() - new Date(last.at).getTime()) / 86_400_000)
  return {
    at: last.at,
    days,
    recent: days < RECENT_DAYS,
    moved: last.changes.filter((c) => !c.graduated).length,
    graduated: last.changes.filter((c) => c.graduated).length,
  }
}

/** Preview: how many active students are in each grade, and the last run. */
export async function GET() {
  const denied = await guard()
  if (denied) return denied

  const sql = getSql()
  const [{ grades }, counts, last] = await Promise.all([
    loadSettings(),
    sql`
      select grade, count(*)::int as count
      from students
      where active
      group by grade
    `.then((rows) => rows as { grade: string; count: number }[]),
    lastPromotion(),
  ])
  return Response.json({ grades, counts, last: summary(last) })
}

/** Run it. Body: { graduate: boolean, again?: boolean }. */
export async function POST(request: NextRequest) {
  const denied = await guard()
  if (denied) return denied

  const body = (await request.json().catch(() => ({}))) as { graduate?: unknown; again?: unknown }
  const graduate = body.graduate !== false
  const again = body.again === true

  const last = summary(await lastPromotion())
  if (last?.recent && !again) {
    return Response.json(
      { error: `${last.days}일 전에 이미 학년 승급을 했습니다. 정말 한 번 더 승급할지 확인해 주세요.`, last },
      { status: 409 }
    )
  }

  // The grade list comes from the saved settings, never from the request.
  const { grades } = await loadSettings()
  if (grades.length < 2) {
    return Response.json({ error: '학년 목록이 두 개 이상 있어야 합니다 (세팅 → 일반).' }, { status: 400 })
  }

  // One statement, so it happens all at once or not at all: a dropped
  // connection halfway can never leave half the roster moved up.
  const rows = (await getSql()`
    with list as (
      select ${grades}::text[] as g
    ),
    picked as (
      select s.id, s.grade, array_position(list.g, s.grade) as pos, cardinality(list.g) as last_pos
      from students s, list
      where s.active and array_position(list.g, s.grade) is not null
    ),
    moved as (
      update students s set
        grade = case when p.pos < p.last_pos then list.g[p.pos + 1] else s.grade end,
        active = case when p.pos = p.last_pos then false else s.active end,
        updated_at = now()
      from picked p, list
      where s.id = p.id and (p.pos < p.last_pos or ${graduate}::boolean)
      returning s.id, p.grade as from_grade, s.grade as to_grade, not s.active as graduated
    ),
    remembered as (
      insert into app_settings (key, value, updated_at)
      select ${LAST_KEY}, jsonb_build_object(
          'at', now(),
          'graduate', ${graduate}::boolean,
          'changes', coalesce(jsonb_agg(jsonb_build_object(
            'id', id, 'from', from_grade, 'to', to_grade, 'graduated', graduated
          )), '[]'::jsonb)
        ), now()
      from moved
      on conflict (key) do update set value = excluded.value, updated_at = now()
    )
    select from_grade, to_grade, graduated, count(*)::int as count
    from moved
    group by from_grade, to_grade, graduated
  `) as { from_grade: string; to_grade: string; graduated: boolean; count: number }[]

  return Response.json({
    moved: rows.filter((r) => !r.graduated).reduce((n, r) => n + r.count, 0),
    graduated: rows.filter((r) => r.graduated).reduce((n, r) => n + r.count, 0),
    steps: rows,
  })
}

/**
 * Undo the last run. A student edited by hand since then (grade changed, made
 * active again) is left as they are now rather than overwritten.
 */
export async function DELETE() {
  const denied = await guard()
  if (denied) return denied

  const rows = (await getSql()`
    with last as (
      delete from app_settings where key = ${LAST_KEY}
      returning value
    ),
    changes as (
      select c.id::uuid as id, c."from", c."to", c.graduated
      from last, jsonb_to_recordset(last.value->'changes')
        as c(id text, "from" text, "to" text, graduated boolean)
    ),
    restored as (
      update students s set
        grade = c."from",
        active = true,
        updated_at = now()
      from changes c
      where s.id = c.id and s.grade = c."to" and s.active = not c.graduated
      returning s.id
    )
    select
      (select count(*) from last)::int as found,
      (select count(*) from changes)::int as total,
      (select count(*) from restored)::int as restored
  `) as { found: number; total: number; restored: number }[]

  const { found, total, restored } = rows[0] ?? { found: 0, total: 0, restored: 0 }
  if (!found) {
    return Response.json({ error: '되돌릴 승급 기록이 없습니다.' }, { status: 404 })
  }
  return Response.json({ restored, skipped: total - restored })
}
