import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { processBroadcastBatch } from '@/lib/broadcasts/process-queue'
import { resolveAccountWhatsAppConfig } from '@/lib/whatsapp/get-account-config'

type ControlAction = 'pause' | 'resume' | 'cancel' | 'retry' | 'start'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * Lifecycle controls for an in-flight or scheduled broadcast.
 * Authenticated account members (agent+) can pause, resume, cancel,
 * retry failed recipients, or kick the server-side send processor.
 */
export async function POST(request: Request, context: RouteContext) {
  const { id: broadcastId } = await context.params

  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: { action?: ControlAction }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const action = body.action
  if (
    !action ||
    !['pause', 'resume', 'cancel', 'retry', 'start'].includes(action)
  ) {
    return NextResponse.json(
      { error: 'action must be pause, resume, cancel, retry, or start' },
      { status: 400 },
    )
  }

  const { data: broadcast, error: loadError } = await supabase
    .from('broadcasts')
    .select('id, status, account_id')
    .eq('id', broadcastId)
    .maybeSingle()

  if (loadError) {
    return NextResponse.json({ error: loadError.message }, { status: 500 })
  }
  if (!broadcast) {
    return NextResponse.json({ error: 'Broadcast not found' }, { status: 404 })
  }

  const status = broadcast.status as string
  const accountId = broadcast.account_id as string

  if (['resume', 'retry', 'start'].includes(action)) {
    const wa = await resolveAccountWhatsAppConfig(supabase, accountId)
    if (!wa.ok) {
      return NextResponse.json({ error: wa.message }, { status: 400 })
    }
  }

  if (action === 'pause') {
    if (status !== 'sending') {
      return NextResponse.json(
        { error: 'Can only pause a sending broadcast' },
        { status: 400 },
      )
    }
    const { error } = await supabase
      .from('broadcasts')
      .update({ status: 'paused' })
      .eq('id', broadcastId)
      .eq('status', 'sending')
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ ok: true, status: 'paused' })
  }

  if (action === 'resume') {
    if (status !== 'paused') {
      return NextResponse.json(
        { error: 'Can only resume a paused broadcast' },
        { status: 400 },
      )
    }
    const { error } = await supabase
      .from('broadcasts')
      .update({ status: 'sending' })
      .eq('id', broadcastId)
      .eq('status', 'paused')
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    const result = await processBroadcastBatch(supabase, broadcastId)
    return NextResponse.json({ ok: true, status: 'sending', process: result })
  }

  if (action === 'cancel') {
    if (!['sending', 'paused', 'scheduled'].includes(status)) {
      return NextResponse.json(
        { error: 'Can only cancel sending, paused, or scheduled broadcasts' },
        { status: 400 },
      )
    }
    const { error: cancelError } = await supabase
      .from('broadcasts')
      .update({ status: 'cancelled' })
      .eq('id', broadcastId)
    if (cancelError) {
      return NextResponse.json({ error: cancelError.message }, { status: 500 })
    }
    const { error: recipientError } = await supabase
      .from('broadcast_recipients')
      .update({
        status: 'failed',
        error_message: 'Cancelled',
      })
      .eq('broadcast_id', broadcastId)
      .eq('status', 'pending')
    if (recipientError) {
      return NextResponse.json({ error: recipientError.message }, { status: 500 })
    }
    return NextResponse.json({ ok: true, status: 'cancelled' })
  }

  if (action === 'retry') {
    const { error: resetError } = await supabase
      .from('broadcast_recipients')
      .update({
        status: 'pending',
        error_message: null,
        sent_at: null,
        whatsapp_message_id: null,
      })
      .eq('broadcast_id', broadcastId)
      .eq('status', 'failed')
    if (resetError) {
      return NextResponse.json({ error: resetError.message }, { status: 500 })
    }
    const { error: statusError } = await supabase
      .from('broadcasts')
      .update({ status: 'sending' })
      .eq('id', broadcastId)
    if (statusError) {
      return NextResponse.json({ error: statusError.message }, { status: 500 })
    }
    const result = await processBroadcastBatch(supabase, broadcastId)
    return NextResponse.json({ ok: true, status: 'sending', process: result })
  }

  // action === 'start'
  if (status !== 'sending') {
    return NextResponse.json(
      { error: 'Can only start processing for a sending broadcast' },
      { status: 400 },
    )
  }
  const result = await processBroadcastBatch(supabase, broadcastId)
  return NextResponse.json({ ok: true, process: result })
}
