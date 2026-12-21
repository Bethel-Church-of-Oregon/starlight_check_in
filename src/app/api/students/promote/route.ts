import { NextRequest } from 'next/server'
import { getSql } from '@/lib/db'
import { hasAdminSession } from '@/lib/admin'
import { GRADUATED, promotionPlan } from '@/lib/grades'
import { loadSettings } from '@/lib/settings'

export const dynamic = 'force-dynamic'

/**
 * 학년 승급, once a year: every active student moves to the next grade on the
 * grade list (Settings → 일반). Which grade is next is read from the grade
 * names (src/lib/grades.ts), not from the list's order. 5th graders (and
 * anyone above) graduate: grade "졸업", made inactive, not deleted, so
 * attendance history stays.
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

/** The plan for the students as they are now, with head counts. */
async function currentPlan() {
  const [{ grades }, counts] = await Promise.all([
    loadSettings(),
    getSql()`
      select grade, count(*)::int as count
      from students
      where active
      group by grade
    `.then((rows) => rows as { grade: string; count: number }[]),
  ])
  const count = new Map(counts.map((c) => [c.grade, c.count]))
  const steps = promotionPlan(grades, [...count.keys()]).map((step) => ({
    ...step,
    count: count.get(step.from) ?? 0,
  }))
  const planned = new Set(steps.map((s) => s.from))
  const untouched = counts.filter((c) => !planned.has(c.grade))
  return { steps, untouched }
}

/** Preview: where each grade goes and how many children, and the last run. */
export async function GET() {
  const denied = await guard()
  if (denied) return denied

  const [plan, last] = await Promise.all([currentPlan(), lastPromotion()])
  return Response.json({ ...plan, last: summary(last) })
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

  // Worked out here from the saved grade list, never taken from the request.
  const steps = (await currentPlan()).steps.filter((s) => s.to !== null || graduate)
  if (steps.length === 0) {
    return Response.json({ error: '승급할 학생이 없습니다. 세팅 → 일반의 학년 목록을 확인해 주세요.' }, { status: 400 })
  }
  const froms = steps.map((s) => s.from)
  // '' stands for "graduates": the steps' own grades are never empty.
  const tos = steps.map((s) => s.to ?? '')

  // One statement, so it happens all at once or not at all: a dropped
  // connection halfway can never leave half the roster moved up.
  const rows = (await getSql()`
    with plan as (
      select * from unnest(${froms}::text[], ${tos}::text[]) as p(from_grade, to_grade)
    ),
    moved as (
      update students s set
        grade = case when p.to_grade = '' then ${GRADUATED} else p.to_grade end,
        active = p.to_grade <> '',
        updated_at = now()
      from plan p
      where s.active and s.grade = p.from_grade
      returning s.id, p.from_grade, s.grade as to_grade, not s.active as graduated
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
