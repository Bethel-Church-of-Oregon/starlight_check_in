'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Avatar, { displayName } from '@/components/Avatar'
import { AlertIcon, ArrowLeftIcon, CheckIcon, PrinterIcon } from '@/components/icons'
import { useApp } from '@/components/app-context'
import { getDevicePrinter } from '@/lib/device-printer'
import { randomCheckInMessage } from '@/lib/messages'
import {
  PrintError,
  buildLabelJob,
  clearBrowserPrint,
  openBrowserPrint,
  prepareBrowserPrint,
  sendToBridge,
} from '@/lib/print-client'
import type { LabelPayload, LabelSettings, PrinterSettings, Student } from '@/lib/types'

type Phase = 'loading' | 'select' | 'submitting' | 'confirm'
/**
 * 'fallback': the bridge could not print it, so the label goes out via
 * AirPrint from this iPad. 'airprinted': the share sheet / print dialog took it.
 */
type PrintPhase =
  | 'idle'
  | 'rendering'
  | 'sending'
  | 'done'
  | 'failed'
  | 'skipped'
  | 'fallback'
  | 'airprinted'

interface PrintArgs {
  labelPayload: LabelPayload
  label: LabelSettings
  printer: PrinterSettings
}

interface HistoryRow {
  id: string
  session_date: string
  checked_in_at: string
}

export default function CheckInScreen() {
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const studentId = params.id
  const app = useApp()

  const [phase, setPhase] = useState<Phase>('loading')
  const [student, setStudent] = useState<Student | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [selected, setSelected] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [message] = useState(() => randomCheckInMessage())
  const [result, setResult] = useState<{
    labelPayload: LabelPayload
    alreadyCheckedIn: boolean
  } | null>(null)
  const [printPhase, setPrintPhase] = useState<PrintPhase>('idle')
  const [printError, setPrintError] = useState<string | null>(null)
  const [returnSeconds, setReturnSeconds] = useState<number | null>(null)
  /** The assembled job, kept so "다시 인쇄" resends the exact same label. */
  const lastJob = useRef<{
    bytes: Uint8Array
    printer: PrinterSettings
    label: string
    /** This iPad's printer on the bridge (Settings → 프린터); null = the first. */
    printerId: string | null
  } | null>(null)
  /** Shown as "<name>에서 인쇄 완료" when the bridge has more than one printer. */
  const [printerName, setPrinterName] = useState<string | null>(null)
  /** What the label was made from, for drawing it again for AirPrint. */
  const lastArgs = useRef<PrintArgs | null>(null)
  /** The AirPrint PDF is made and the button can print right away. */
  const [fallbackReady, setFallbackReady] = useState(false)
  /** Why the bridge did not print it: true = it never answered at all. */
  const [bridgeDown, setBridgeDown] = useState(false)
  /** The share sheet refused to open (iOS wants a fresh tap): ask again. */
  const [airPrintRetry, setAirPrintRetry] = useState(false)

  // Do not leave a child's label sitting in the page after we leave it.
  useEffect(() => () => clearBrowserPrint(), [])

  // --- load the student ---------------------------------------------------
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch(`/api/students/${studentId}`, { cache: 'no-store' })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error ?? 'not found')
        if (cancelled) return
        setStudent(data.student)
        setHistory(data.history ?? [])
        setPhase('select')
      } catch {
        if (!cancelled) {
          setError('학생 정보를 불러올 수 없습니다.')
          setPhase('select')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [studentId])

  const alreadyToday = useMemo(() => {
    const todayRow = history.find((h) => isToday(h.session_date, app.general.timezone))
    return todayRow ?? null
  }, [history, app.general.timezone])

  // --- printing -------------------------------------------------------------
  // The bridge could not print it: make the label as a PDF and show an
  // "AirPrint로 인쇄" button. Nothing opens by itself — iOS only shows the
  // share sheet straight after a tap, so the PDF is made now and the tap on
  // the button hands it over with nothing left to wait for.
  const startFallback = useCallback(async () => {
    const args = lastArgs.current
    if (!args) return
    setPrintPhase('fallback')
    setFallbackReady(false)
    setAirPrintRetry(false)
    try {
      await prepareBrowserPrint({
        payload: args.labelPayload,
        label: args.label,
        printer: args.printer,
      })
      setFallbackReady(true)
    } catch {
      setPrintError('AirPrint용 이름표를 만들지 못했습니다.')
      setPrintPhase('failed')
    }
  }, [])

  const airPrint = useCallback(() => {
    // Called straight from the tap: no await before openBrowserPrint().
    void openBrowserPrint().then((outcome) => {
      if (outcome === 'shared' || outcome === 'opened') {
        setPrintPhase('airprinted')
      } else {
        setAirPrintRetry(outcome === 'blocked')
      }
    })
  }, [])

  const send = useCallback(async () => {
    const job = lastJob.current
    if (!job) return
    setPrintPhase('sending')
    setPrintError(null)
    try {
      await sendToBridge(job.printer, job.bytes, job.label, job.printerId)
      setPrintPhase('done')
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : '인쇄에 실패했습니다.')
      if (err instanceof PrintError && err.airPrintMayHelp) {
        setBridgeDown(err.bridgeDown)
        await startFallback()
      } else {
        setPrintPhase('failed')
      }
    }
  }, [startFallback])

  const runPrint = useCallback(
    async (args: PrintArgs) => {
      if (!args.printer?.enabled) {
        setPrintPhase('skipped')
        return
      }
      lastArgs.current = args
      try {
        setPrintPhase('rendering')
        const bytes = await buildLabelJob({
          payload: args.labelPayload,
          label: args.label,
          printer: args.printer,
        })
        const name = args.labelPayload.koreanName ?? args.labelPayload.englishName ?? ''
        const devicePrinter = getDevicePrinter()
        setPrinterName(devicePrinter?.name ?? null)
        lastJob.current = {
          bytes,
          printer: args.printer,
          label: `${name} ${args.labelPayload.securityCode}`.trim(),
          printerId: devicePrinter?.id ?? null,
        }
      } catch (err) {
        setPrintError(err instanceof PrintError ? err.message : '이름표를 만들지 못했습니다.')
        setPrintPhase('failed')
        return
      }
      await send()
    },
    [send]
  )

  // --- check in -----------------------------------------------------------
  const submit = useCallback(async () => {
    if (!selected || phase === 'submitting') return
    setPhase('submitting')
    setError(null)

    try {
      const response = await fetch('/api/checkins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? 'check-in failed')

      setResult({ labelPayload: data.labelPayload, alreadyCheckedIn: data.alreadyCheckedIn })
      setPhase('confirm')

      void runPrint({
        labelPayload: data.labelPayload,
        label: data.label,
        printer: data.printer,
      })

      setReturnSeconds(data.autoReturnSeconds ?? app.general.autoReturnSeconds ?? 5)
    } catch (err) {
      setError(err instanceof Error ? err.message : '체크인에 실패했습니다.')
      setPhase('select')
    }
  }, [selected, phase, studentId, app.general.autoReturnSeconds, runPrint])

  // --- auto-return to the default screen ----------------------------------
  // The countdown starts once the label has actually come out, so a child is
  // never sent back to the search screen while their tag is still printing.
  const goHome = useCallback(() => router.push('/'), [router])

  useEffect(() => {
    if (phase !== 'confirm' || returnSeconds === null) return
    if (printPhase !== 'done' && printPhase !== 'skipped' && printPhase !== 'airprinted') return
    const id = setTimeout(goHome, returnSeconds * 1000)
    return () => clearTimeout(id)
  }, [phase, returnSeconds, printPhase, goHome])

  // ---------------------------------------------------------------- render
  if (phase === 'confirm' && result) {
    return (
      <div className="confirm">
        <p className="confirmBig">{message.big}</p>
        <p className="confirmSmall">{message.small}</p>

        <div className="confirmNames">
          <div className="confirmCard">
            <Avatar
              korean={result.labelPayload.koreanName}
              english={result.labelPayload.englishName}
              size="lg"
            />
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: 28, fontWeight: 700 }}>
                {displayName(result.labelPayload.koreanName, result.labelPayload.englishName)}
              </div>
              <div style={{ fontSize: 16, opacity: 0.9 }}>
                {result.labelPayload.grade}
              </div>
            </div>
            <div className="confirmCodeBox">{result.labelPayload.securityCode}</div>
          </div>
        </div>

        {result.alreadyCheckedIn && (
          <p className="confirmSmall" style={{ marginTop: 14 }}>
            이미 체크인되어 있어서 이름표만 다시 인쇄해요
          </p>
        )}

        <div className="confirmStatus" role="status">
          <PrinterIcon size={18} />
          <span>{printStatusText(printPhase, printError, printerName, bridgeDown, airPrintRetry)}</span>
        </div>

        {printPhase === 'fallback' ? (
          <div style={{ display: 'flex', gap: 10, marginTop: 22, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="btn btnLarge btnPrimary"
              disabled={!fallbackReady}
              onClick={airPrint}
            >
              {fallbackReady ? <PrinterIcon size={18} /> : <span className="spinner" />} AirPrint로 인쇄
            </button>
            <button type="button" className="btn btnLarge" onClick={() => void send()}>
              브릿지 다시 시도
            </button>
            <button type="button" className="btn btnLarge" onClick={goHome}>
              확인
            </button>
          </div>
        ) : printPhase === 'failed' ? (
          <div style={{ display: 'flex', gap: 10, marginTop: 22, flexWrap: 'wrap', justifyContent: 'center' }}>
            {lastJob.current && (
              <button type="button" className="btn btnLarge" onClick={() => void send()}>
                다시 인쇄
              </button>
            )}
            <button type="button" className="btn btnLarge" onClick={goHome}>
              확인
            </button>
          </div>
        ) : (
          returnSeconds !== null &&
          (printPhase === 'done' || printPhase === 'skipped' || printPhase === 'airprinted') && (
            <div className="progressTrack" aria-hidden="true">
              <div
                className="progressBar"
                style={{ animationDuration: `${returnSeconds}s` }}
              />
            </div>
          )
        )}
      </div>
    )
  }

  return (
    <div className="stack">
      <div className="card">
        <div className="cardHeader">
          <span>Please choose</span>
        </div>

        <div className="cardBody">
          {error && (
            <div className="banner bannerError" style={{ marginBottom: 14 }} role="alert">
              <AlertIcon size={18} />
              <span>{error}</span>
            </div>
          )}

          {phase === 'loading' && <div className="emptyState">불러오는 중…</div>}

          {student && (
            <>
              <div className="personRow">
                <button
                  type="button"
                  className={`checkbox ${selected ? 'checkboxOn' : ''}`}
                  aria-pressed={selected}
                  aria-label={`Select ${displayName(student.korean_name, student.english_name)}`}
                  onClick={() => setSelected((v) => !v)}
                >
                  <CheckIcon size={20} />
                </button>

                <Avatar korean={student.korean_name} english={student.english_name} />

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="personName">
                    {displayName(student.korean_name, student.english_name)}
                  </div>
                  {student.korean_name && student.english_name && (
                    <div style={{ color: 'var(--text-muted)', fontSize: 16, marginTop: 2 }}>
                      {student.english_name}
                    </div>
                  )}
                  <div className="personMeta">
                    <span className="chip">{student.grade}</span>
                    {alreadyToday && (
                      <span className="chip chipGreen">
                        오늘 체크인됨
                      </span>
                    )}
                    {student.allergies && (
                      <span className="chip chipWarn">알러지: {student.allergies}</span>
                    )}
                    {student.medical_notes && (
                      <span className="chip chipWarn">{student.medical_notes}</span>
                    )}
                  </div>
                </div>
              </div>

            </>
          )}
        </div>

        <div className="cardFooter">
          <button type="button" className="btn" onClick={() => router.push('/')}>
            <ArrowLeftIcon size={16} />
            Go back
          </button>
          <button
            type="button"
            className="btn btnPrimary btnLarge"
            disabled={!selected || phase === 'submitting' || !student}
            onClick={() => void submit()}
          >
            {phase === 'submitting' ? (
              <>
                <span className="spinner" /> 체크인 중…
              </>
            ) : alreadyToday ? (
              '이름표 다시 인쇄'
            ) : (
              'Check in 1 person'
            )}
          </button>
        </div>
      </div>
    </div>
  )
}

function printStatusText(
  phase: PrintPhase,
  error: string | null,
  printerName: string | null,
  bridgeDown: boolean,
  airPrintRetry: boolean
): string {
  switch (phase) {
    case 'idle':
    case 'rendering':
      return '이름표 준비 중…'
    case 'sending':
      return printerName ? `${printerName}에서 이름표 인쇄 중…` : '이름표 인쇄 중…'
    case 'done':
      return printerName ? `${printerName}에서 이름표 인쇄 완료` : '이름표 인쇄 완료'
    case 'skipped':
      return '인쇄가 꺼져 있습니다'
    case 'failed':
      return error ?? '인쇄에 실패했습니다'
    case 'fallback': {
      if (airPrintRetry) return '[AirPrint로 인쇄]를 한 번 더 눌러 주세요'
      const why = bridgeDown ? '브릿지에 연결할 수 없어요' : `브릿지로 인쇄하지 못했어요 (${error ?? '오류'})`
      return `${why} — [AirPrint로 인쇄]를 누르고 공유 창에서 [프린트]를 고르세요`
    }
    case 'airprinted':
      return 'AirPrint로 이름표를 보냈어요'
  }
}

// ---------------------------------------------------------------- helpers

function isToday(sessionDate: string, timezone: string): boolean {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  return sessionDate.slice(0, 10) === today
}
