'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { XIcon } from '@/components/icons'
import { Notice } from './shared'

interface LastRun {
  at: string
  days: number
  recent: boolean
  moved: number
  graduated: number
}

interface Preview {
  /** Worked out by the server from the grade names (src/lib/grades.ts). */
  steps: { from: string; to: string | null; count: number }[]
  /** Grades it cannot place, left as they are. */
  untouched: { grade: string; count: number }[]
  last: LastRun | null
}

/**
 * 학년 승급 — once a year every active student moves up one grade; the top
 * grade graduates (made inactive, history kept). Shows exactly what the
 * server will do first, and can undo the last run.
 */
export default function PromoteDialog({
  onClose,
  onDone,
}: {
  onClose: () => void
  /** A run or an undo finished; the message is for the roster screen. */
  onDone: (message: string) => void
}) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [graduate, setGraduate] = useState(true)
  const [again, setAgain] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const response = await fetch('/api/students/promote', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? 'failed')
      setPreview(data)
    } catch {
      setError('학생 수를 불러올 수 없습니다.')
    }
  }, [])

  useEffect(() => void load(), [load])

  const plan = useMemo(() => {
    if (!preview) return null
    const { steps } = preview
    const top = steps.filter((s) => s.to === null)
    const moving = steps.filter((s) => s.to).reduce((n, s) => n + s.count, 0)
    const graduating = top.reduce((n, s) => n + s.count, 0)
    return {
      steps,
      topNames: top.map((s) => s.from).join(', '),
      total: moving + (graduate ? graduating : 0),
    }
  }, [preview, graduate])

  const recent = preview?.last?.recent ?? false

  const run = async () => {
    if (!plan) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/students/promote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ graduate, again }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '학년 승급에 실패했습니다.')
      onDone(
        `학년 승급 완료: ${data.moved}명 한 학년 위로` +
          (data.graduated ? `, ${data.graduated}명 졸업(비활성)` : '') +
          '. 잘못했다면 [학년 승급]에서 되돌릴 수 있습니다.'
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : '학년 승급에 실패했습니다.')
      void load()
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    const last = preview?.last
    if (!last) return
    if (!confirm(`${formatDate(last.at)}의 학년 승급을 되돌릴까요?`)) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/students/promote', { method: 'DELETE' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '되돌리지 못했습니다.')
      onDone(
        `승급을 되돌렸습니다: ${data.restored}명` +
          (data.skipped ? ` (그 뒤에 직접 수정한 ${data.skipped}명은 그대로 두었습니다)` : '') +
          '.'
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : '되돌리지 못했습니다.')
      void load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modalBackdrop" role="dialog" aria-modal="true" aria-label="학년 승급">
      <div className="modal" style={{ width: 'min(560px, 100%)', maxHeight: '90dvh', display: 'flex', flexDirection: 'column' }}>
        <div className="cardHeader">
          <span>학년 승급</span>
          <button type="button" className="iconBtn" onClick={onClose} aria-label="Close">
            <XIcon size={18} />
          </button>
        </div>

        <div className="cardBody" style={{ overflowY: 'auto' }}>
          {error && <Notice kind="error">{error}</Notice>}

          <p style={{ marginTop: 0, color: 'var(--text-muted)', fontSize: 15, lineHeight: 1.5 }}>
            활성 학생 모두를 한 학년씩 승급합니다. 지난 출석 기록의 학년은 바뀌지 않습니다.
          </p>

          {!preview && !error && <div className="emptyState">불러오는 중…</div>}

          {plan && preview && (
            <>
              <table className="table" style={{ marginBottom: 14 }}>
                <tbody>
                  {plan.steps.map((step) => (
                    <tr key={step.from}>
                      <td style={{ width: '30%' }}>{step.from}</td>
                      <td style={{ width: '40%' }}>
                        →{' '}
                        {step.to ? (
                          step.to
                        ) : graduate ? (
                          <strong>졸업 (비활성)</strong>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>그대로</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>{step.count}명</td>
                    </tr>
                  ))}
                  {preview.untouched.map((u) => (
                    <tr key={u.grade} style={{ color: 'var(--text-muted)' }}>
                      <td>{u.grade}</td>
                      <td>→ 그대로 (알 수 없는 학년)</td>
                      <td style={{ textAlign: 'right' }}>{u.count}명</td>
                    </tr>
                  ))}
                  {plan.steps.length === 0 && preview.untouched.length === 0 && (
                    <tr>
                      <td colSpan={3} style={{ color: 'var(--text-muted)' }}>
                        활성 학생이 없습니다.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>

              {plan.topNames && (
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 15, marginBottom: 14 }}>
                  <input
                    type="checkbox"
                    checked={graduate}
                    onChange={(e) => setGraduate(e.target.checked)}
                    style={{ marginTop: 3 }}
                  />
                  <span>
                    {plan.topNames} 학생은 졸업 처리 (비활성)
                    <span className="fieldHint" style={{ display: 'block' }}>
                      학년이 ‘졸업’으로 바뀌고 체크인 검색에서 빠집니다. 지워지지는 않고, 출석 기록도 그대로 남습니다.
                    </span>
                  </span>
                </label>
              )}

              {preview.last && (
                <Notice kind={recent ? 'warn' : 'info'}>
                  마지막 승급: {formatDate(preview.last.at)} ({preview.last.days}일 전) —{' '}
                  {preview.last.moved}명 승급
                  {preview.last.graduated ? `, ${preview.last.graduated}명 졸업` : ''}
                </Notice>
              )}

              {recent && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 15, margin: '12px 0' }}>
                  <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />
                  올해 이미 승급했지만, 한 번 더 승급하는 게 맞습니다
                </label>
              )}
            </>
          )}
        </div>

        <div className="cardFooter">
          {preview?.last ? (
            <button type="button" className="btn" onClick={() => void undo()} disabled={busy}>
              마지막 승급 되돌리기
            </button>
          ) : (
            <span />
          )}
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose} disabled={busy}>
              취소
            </button>
            <button
              type="button"
              className="btn btnPrimary"
              onClick={() => void run()}
              disabled={busy || !plan || plan.total === 0 || (recent && !again)}
            >
              {busy ? <span className="spinner" /> : `${plan?.total ?? 0}명 학년 승급`}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }).format(
    new Date(iso)
  )
}
