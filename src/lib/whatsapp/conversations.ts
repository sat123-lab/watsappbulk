import type { SupabaseClient } from '@supabase/supabase-js'

export type ConversationRow = {
  id: string
  account_id: string
  user_id: string
  contact_id: string
  status: string
  last_message_text: string | null
  last_message_at: string | null
  unread_count: number | null
  assigned_agent_id: string | null
  created_at: string
  updated_at: string
}

/**
 * Find the latest conversation for a contact in an account, or create one.
 * Prefer open/pending over closed when multiple rows exist.
 */
export async function findOrCreateConversation(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  args: {
    accountId: string
    userId: string
    contactId: string
  },
): Promise<{ conversation: ConversationRow; created: boolean } | null> {
  const { accountId, userId, contactId } = args

  const { data: existingRows, error: findError } = await supabase
    .from('conversations')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(10)

  if (findError) {
    console.error('[findOrCreateConversation] lookup failed:', findError)
    return null
  }

  const rows = (existingRows ?? []) as ConversationRow[]
  if (rows.length > 0) {
    const preferred =
      rows.find((r) => r.status === 'open') ||
      rows.find((r) => r.status === 'pending') ||
      rows[0]
    return { conversation: preferred, created: false }
  }

  const { data: created, error: createError } = await supabase
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: userId,
      contact_id: contactId,
      status: 'open',
    })
    .select('*')
    .single()

  if (createError || !created) {
    console.error('[findOrCreateConversation] insert failed:', createError)
    return null
  }

  return { conversation: created as ConversationRow, created: true }
}
