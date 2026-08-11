'use client'

import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { isWhatsAppReadyFromPublicRow } from '@/lib/whatsapp/whatsapp-status'

const PUBLIC_COLUMNS =
  'id, phone_number_id, waba_id, status, connected_at' as const

/**
 * True when WhatsApp is fully configured AND status is connected (after Test).
 * Does not ping Meta — safe to call on every page.
 */
export function useWhatsAppReady(): {
  ready: boolean
  loading: boolean
  status: 'connected' | 'disconnected' | 'unknown'
} {
  const { accountId, profileLoading } = useAuth()
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState<'connected' | 'disconnected' | 'unknown'>('unknown')

  const load = useCallback(async () => {
    if (!accountId) {
      setReady(false)
      setStatus('disconnected')
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const supabase = createClient()
      const { data } = await supabase
        .from('whatsapp_config')
        .select(PUBLIC_COLUMNS)
        .eq('account_id', accountId)
        .maybeSingle()

      const isReady = isWhatsAppReadyFromPublicRow(data)
      setReady(isReady)
      setStatus(isReady ? 'connected' : data ? 'disconnected' : 'unknown')
    } catch {
      setReady(false)
      setStatus('disconnected')
    } finally {
      setLoading(false)
    }
  }, [accountId])

  useEffect(() => {
    if (profileLoading) return
    void load()
  }, [profileLoading, load])

  return { ready, loading, status }
}
