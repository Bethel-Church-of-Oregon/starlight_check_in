'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useVisiblePolling } from '@/lib/use-visible-polling'
import { usePathname, useRouter } from 'next/navigation'
import { useApp } from './app-context'
import { bridgeConfigured, fetchBridgeStatus, type BridgeStatus } from '@/lib/print-client'
import { useDevicePrinter } from '@/lib/device-printer'
import { GearIcon, PrinterIcon, RefreshIcon } from './icons'
import AdminCodeDialog from './AdminCodeDialog'

/**
 * The persistent chrome: the title bar with "Start over" and the footer with
 * the printer indicator and the gear. Both stay on screen on every route,
 * which is what makes the app feel like the kiosk it replaces.
 */
export default function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const { general, admin, refresh, printer } = useApp()
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [codeOpen, setCodeOpen] = useState(false)
  const devicePrinter = useDevicePrinter()
  const devicePrinterId = devicePrinter?.id ?? null

  // --- printer heartbeat -------------------------------------------------
  // Asks the bridge on the LAN, never the cloud, so a kiosk left on all week
  // does not keep the database awake. Only while the screen is on. It watches
  // this iPad's own printer (Settings → 프린터).
  const checkPrinter = useCallback(async () => {
    if (!printer.enabled || !bridgeConfigured(printer)) {
      setStatus(null)
      return
    }
    setStatus(await fetchBridgeStatus(printer, devicePrinterId))
  }, [printer, devicePrinterId])

  useVisiblePolling(checkPrinter, 30000)

  // A different printer was picked (or the settings changed): show its state
  // now, not at the next tick.
  useEffect(() => {
    void checkPrinter()
  }, [checkPrinter])

  useKeepAwake()

  const startOver = useCallback(() => {
    if (pathname === '/') {
      // Already home: clear whatever is in the search box.
      window.dispatchEvent(new CustomEvent('starlight:start-over'))
    } else {
      router.push('/')
    }
  }, [pathname, router])

  // The code is asked for every time the gear is pressed: no "still signed
  // in" shortcut, since the iPad sits in front of children and parents.
  const openSettings = useCallback(() => {
    if (pathname === '/settings') {
      router.push('/')
      return
    }
    setCodeOpen(true)
  }, [pathname, router])

  // Leaving Settings by any route (gear, Start over, 로그아웃) ends the admin
  // session, so the settings screen can never be reopened without the code.
  const previousPath = useRef(pathname)
  useEffect(() => {
    const left = previousPath.current === '/settings' && pathname !== '/settings'
    previousPath.current = pathname
    if (!left) return
    void fetch('/api/admin/auth', { method: 'DELETE' })
      .catch(() => {})
      .then(() => refresh())
  }, [pathname, refresh])

  const dot = printerDotClass(status, printer)

  return (
    <div className="shell">
      <header className="appHeader">
        <h1>{general.churchName}</h1>
        <button type="button" className="btn" onClick={startOver}>
          Start over
        </button>
      </header>

      <main className="appMain">{children}</main>

      <footer className="appFooter">
        <span className="printerStatus" title={printerTitle(status, printer)} role="status">
          <span className="printerWrap">
            <PrinterIcon size={20} />
            <span className={`printerDot ${dot}`} />
          </span>
          <span className="printerStatusText">{printerLabel(status, printer)}</span>
        </span>
        {/* The home-screen app has no browser reload button. The service worker
            fetches pages from the network first, so this also picks up a new
            deployment. */}
        <button
          type="button"
          className="iconBtn"
          onClick={() => window.location.reload()}
          aria-label="새로고침"
          title="새로고침"
        >
          <RefreshIcon size={19} />
        </button>
        <button
          type="button"
          className="iconBtn"
          onClick={openSettings}
          aria-label={pathname === '/settings' ? 'Leave settings' : 'Settings'}
        >
          <GearIcon size={19} />
        </button>
      </footer>

      {codeOpen && (
        <AdminCodeDialog
          onClose={() => setCodeOpen(false)}
          onSuccess={async () => {
            setCodeOpen(false)
            await refresh()
            router.push('/settings')
          }}
        />
      )}

      {admin && pathname !== '/settings' && <span className="srOnly">admin session active</span>}
    </div>
  )
}

function printerDotClass(
  status: BridgeStatus | null,
  printer: { enabled: boolean; bridgeUrl?: string }
): string {
  if (!printer.enabled || !bridgeConfigured({ bridgeUrl: printer.bridgeUrl ?? '' })) return 'dotIdle'
  if (!status) return 'dotIdle'
  if (!status.bridgeReachable || !status.printerReachable) return 'dotOffline'
  if (!status.ok) return 'dotBusy'
  return 'dotOnline'
}

/** The short words next to the printer icon. The hover title has the detail. */
function printerLabel(
  status: BridgeStatus | null,
  printer: { enabled: boolean; bridgeUrl?: string }
): string {
  if (!printer.enabled) return '인쇄 꺼짐'
  if (!bridgeConfigured({ bridgeUrl: printer.bridgeUrl ?? '' })) return '브릿지 미설정'
  if (!status) return '연결 확인 중…'
  if (!status.bridgeReachable) return '브릿지 연결 끊김'
  if (!status.printerReachable) return '프린터 연결 안 됨'
  if (!status.ok) {
    // "용지가 없습니다 (No media)" → "용지가 없습니다"
    return status.messages[0]?.replace(/\s*\([^)]*\)\s*$/, '') || '프린터 확인 필요'
  }
  return status.printer && status.printers.length > 1 ? `연결됨 · ${status.printer.name}` : '브릿지 연결됨'
}

function printerTitle(
  status: BridgeStatus | null,
  printer: { enabled: boolean; bridgeUrl?: string }
): string {
  if (!printer.enabled) return '인쇄가 꺼져 있습니다'
  if (!bridgeConfigured({ bridgeUrl: printer.bridgeUrl ?? '' })) return '브릿지 주소가 없습니다 — 세팅에서 입력'
  if (!status) return '프린터 상태 확인 중'
  if (!status.bridgeReachable) return '프린트 브릿지에 연결할 수 없습니다'
  const name = status.printer && status.printers.length > 1 ? `${status.printer.name}: ` : ''
  if (!status.printerReachable) return name + (status.messages[0] ?? '브릿지가 프린터에 연결하지 못했습니다')
  if (!status.ok) return name + (status.messages.join(' / ') || '프린터 오류')
  return `${name}프린터 정상`
}

/**
 * Keeps the iPad's screen from sleeping between families. Safari 16.4+ only;
 * everywhere else this is a no-op.
 */
function useKeepAwake() {
  const sentinel = useRef<WakeLockSentinel | null>(null)

  useEffect(() => {
    let cancelled = false

    const acquire = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: WakeLock }
        if (!nav.wakeLock || document.visibilityState !== 'visible') return
        const lock = await nav.wakeLock.request('screen')
        if (cancelled) {
          void lock.release()
          return
        }
        sentinel.current = lock
      } catch {
        /* denied or unsupported — nothing to do */
      }
    }

    void acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', acquire)
      void sentinel.current?.release().catch(() => {})
      sentinel.current = null
    }
  }, [])
}
