#!/usr/bin/env node
/**
 * Make (or replace) the key the Google Apps Script uses to fetch the weekly
 * attendance report (scripts/weekly-report.gs → /api/reports/weekly).
 *
 * Only a SHA-256 hash of the key is stored, in app_settings 'report_key'.
 * The key itself is printed once: put it in the Apps Script's Script
 * Properties as REPORT_KEY. Running this again makes a new key and the old
 * one stops working.
 *
 *   node --env-file=.env.local scripts/report-key.mjs
 */
import { createHash, randomBytes } from 'node:crypto'
import pg from 'pg'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('DATABASE_URL is not set.')
  process.exit(1)
}

const key = randomBytes(24).toString('base64url')
const hash = createHash('sha256').update(key).digest('hex')

const client = new pg.Client({ connectionString })
await client.connect()
try {
  await client.query(
    `insert into app_settings (key, value, updated_at)
     values ('report_key', $1::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify({ hash })]
  )
} finally {
  await client.end()
}

console.log('Report key (put it in the Apps Script as REPORT_KEY):')
console.log(key)
