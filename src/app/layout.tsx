import type { Metadata, Viewport } from 'next'
import { Lato } from 'next/font/google'
import './globals.css'
import { AppProvider } from '@/components/app-context'
import AppShell from '@/components/AppShell'
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister'

/**
 * Lato is the label's face (src/lib/label.ts draws with it on a canvas). It is
 * downloaded at build time and served from this app, so the iPad needs no
 * font install and no Google request. Only the CSS variable is used; the
 * screens keep their own font.
 */
const lato = Lato({
  weight: ['400', '700'],
  subsets: ['latin'],
  display: 'block',
  variable: '--font-lato',
})

export const metadata: Metadata = {
  title: 'Bethel Starlight Check-in',
  description: 'Children’s ministry check-in for Bethel Starlight',
  applicationName: 'Starlight Check-in',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Check-in',
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
  formatDetection: { telephone: false },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  // A kiosk that a child can pinch-zoom is a kiosk that needs resetting.
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#8459a8',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className={lato.variable}>
      <body>
        <AppProvider>
          <AppShell>{children}</AppShell>
        </AppProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  )
}
