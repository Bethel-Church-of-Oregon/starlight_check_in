'use client'

import { useSyncExternalStore } from 'react'

/**
 * Which of the bridge's printers *this* iPad prints to.
 *
 * Kept on the device (localStorage), not in the database: the app settings
 * are shared by every iPad, but each check-in station has its own printer
 * next to it. Nothing chosen means the bridge's first printer, which is also
 * what a one-printer setup wants.
 */
export interface DevicePrinter {
  id: string
  name: string
}

const STORAGE_KEY = 'starlight:printer'
const CHANGE_EVENT = 'starlight:printer-change'

let cachedRaw: string | null | undefined
let cachedValue: DevicePrinter | null = null

export function getDevicePrinter(): DevicePrinter | null {
  if (typeof window === 'undefined') return null
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  // useSyncExternalStore needs the same object back while nothing changed.
  if (raw === cachedRaw) return cachedValue
  cachedRaw = raw
  try {
    const parsed = raw ? JSON.parse(raw) : null
    cachedValue =
      parsed && typeof parsed.id === 'string' && parsed.id
        ? { id: parsed.id, name: typeof parsed.name === 'string' ? parsed.name : parsed.id }
        : null
  } catch {
    cachedValue = null
  }
  return cachedValue
}

export function setDevicePrinter(printer: DevicePrinter | null): void {
  try {
    if (printer) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(printer))
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* private mode — the choice just does not stick */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

/** This iPad's printer, re-rendering whenever it is changed. */
export function useDevicePrinter(): DevicePrinter | null {
  return useSyncExternalStore(subscribe, getDevicePrinter, () => null)
}
