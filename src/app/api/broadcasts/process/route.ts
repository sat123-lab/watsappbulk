import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/broadcasts/admin-client'
import { processBroadcastBatch } from '@/lib/broadcasts/process-queue'

const BROADCAST_LIMIT = 10

function verifyCronSecret(request: Request): boolean {
  const expected = process.env.BROADCAST_CRON_SECRET
  if (!expected) return false

  const authHeader = request.headers.get('authorization') ?? ''
  const bearer = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : ''
  const supplied = bearer || request.headers.get('x-cron-secret') || ''

  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (suppliedBuf.length !== expectedBuf.length) return false
  return timingSafeEqual(suppliedBuf, expectedBuf)
}

/**
 * Drain due scheduled broadcasts and continue in-flight sends.
 * Hit on a schedule (Vercel Cron / external pinger) with
 * `Authorization: Bearer ${BROADCAST_CRON_SECRET}` or
 * `x-cron-secret`.
 */
export async function GET(request: Request) {
  if (!process.env.BROADCAST_CRON_SECRET) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = supabaseAdmin()
  const now = new Date().toISOString()

  const { data: dueScheduled, error: scheduledError } = await admin
    .from('broadcasts')
    .select('id')
    .eq('status', 'scheduled')
    .lte('scheduled_at', now)
    .order('scheduled_at', { ascending: true })
    .limit(BROADCAST_LIMIT)

  if (scheduledError) {
    return NextResponse.json({ error: scheduledError.message }, { status: 500 })
  }

  const { data: sending, error: sendingError } = await admin
    .from('broadcasts')
    .select('id')
    .eq('status', 'sending')
    .order('updated_at', { ascending: true })
    .limit(BROADCAST_LIMIT)

  if (sendingError) {
    return NextResponse.json({ error: sendingError.message }, { status: 500 })
  }

  const ids = [
    ...new Set([
      ...(dueScheduled ?? []).map((r) => r.id as string),
      ...(sending ?? []).map((r) => r.id as string),
    ]),
  ].slice(0, BROADCAST_LIMIT)

  if (ids.length === 0) {
    return NextResponse.json({ processed: 0, results: [] })
  }

  const results = []
  for (const id of ids) {
    const result = await processBroadcastBatch(admin, id)
    results.push(result)
  }

  return NextResponse.json({
    processed: results.filter((r) => !r.skipped || r.processed > 0).length,
    results,
  })
}
