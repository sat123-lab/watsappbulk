import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { findOrCreateConversation } from '@/lib/whatsapp/conversations'

/**
 * POST /api/conversations
 * Body: { contact_id: string }
 * Find or create an open chat for the contact, then return conversation_id.
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle()

    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    const body = await request.json()
    const contactId =
      typeof body.contact_id === 'string' ? body.contact_id.trim() : ''

    if (!contactId) {
      return NextResponse.json(
        { error: 'contact_id is required' },
        { status: 400 },
      )
    }

    const { data: contact, error: contactError } = await supabase
      .from('contacts')
      .select('id, account_id, name, phone')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle()

    if (contactError || !contact) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 })
    }

    const result = await findOrCreateConversation(supabase, {
      accountId,
      userId: user.id,
      contactId: contact.id,
    })

    if (!result) {
      return NextResponse.json(
        { error: 'Failed to create conversation' },
        { status: 500 },
      )
    }

    return NextResponse.json({
      conversation_id: result.conversation.id,
      contact_id: contact.id,
      created: result.created,
      conversation: result.conversation,
    })
  } catch (error) {
    console.error('Error in POST /api/conversations:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
