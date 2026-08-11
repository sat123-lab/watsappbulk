'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { toast } from 'sonner'
import type { Contact, Conversation } from '@/types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Loader2, Search, UserRound } from 'lucide-react'

interface NewChatDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConversationReady: (conversation: Conversation) => void
}

export function NewChatDialog({
  open,
  onOpenChange,
  onConversationReady,
}: NewChatDialogProps) {
  const { accountId } = useAuth()
  const [contacts, setContacts] = useState<Contact[]>([])
  const [loading, setLoading] = useState(false)
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!open || !accountId) return
    let cancelled = false
    setLoading(true)
    ;(async () => {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('contacts')
        .select('*')
        .eq('account_id', accountId)
        .order('name', { ascending: true })
        .limit(500)

      if (cancelled) return
      if (error) {
        console.error('Failed to load contacts for new chat:', error)
        toast.error('Failed to load contacts')
        setContacts([])
      } else {
        setContacts((data as Contact[]) ?? [])
      }
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [open, accountId])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return contacts
    return contacts.filter((c) => {
      const name = c.name?.toLowerCase() ?? ''
      const phone = c.phone?.toLowerCase() ?? ''
      return name.includes(q) || phone.includes(q)
    })
  }, [contacts, search])

  const handlePick = useCallback(
    async (contact: Contact) => {
      setOpeningId(contact.id)
      try {
        const res = await fetch('/api/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contact_id: contact.id }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.conversation_id) {
          toast.error(data.error || 'Failed to open chat')
          return
        }

        const supabase = createClient()
        const { data: conv, error } = await supabase
          .from('conversations')
          .select('*, contact:contacts(*)')
          .eq('id', data.conversation_id)
          .maybeSingle()

        if (error || !conv) {
          toast.error('Chat created but failed to load. Refresh Inbox.')
          return
        }

        onConversationReady(conv as Conversation)
        onOpenChange(false)
        setSearch('')
      } catch (err) {
        console.error('New chat failed:', err)
        toast.error('Failed to open chat')
      } finally {
        setOpeningId(null)
      }
    },
    [onConversationReady, onOpenChange],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-slate-700 bg-slate-900 text-slate-200 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-white">New chat</DialogTitle>
          <DialogDescription className="text-slate-400">
            Pick a contact to start or continue a WhatsApp conversation.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contacts..."
            className="border-slate-700 bg-slate-800 pl-9 text-sm text-white placeholder-slate-500"
          />
        </div>

        <ScrollArea className="h-72 rounded-md border border-slate-800">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-slate-500">
              {contacts.length === 0
                ? 'No contacts yet. Add a contact first.'
                : 'No contacts match your search.'}
            </div>
          ) : (
            <div className="flex flex-col p-1">
              {filtered.map((contact) => {
                const label = contact.name || contact.phone
                const busy = openingId === contact.id
                return (
                  <button
                    key={contact.id}
                    type="button"
                    disabled={Boolean(openingId)}
                    onClick={() => void handlePick(contact)}
                    className="flex items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-slate-800 disabled:opacity-60"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-700 text-sm text-white">
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <UserRound className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">
                        {label}
                      </p>
                      {contact.name && (
                        <p className="truncate text-xs text-slate-400">
                          {contact.phone}
                        </p>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
