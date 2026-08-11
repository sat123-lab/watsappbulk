import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
config({ path: path.join(root, '.env.local') })

const REQUIRED_TABLES = [
  'profiles',
  'contacts',
  'tags',
  'contact_tags',
  'custom_fields',
  'contact_custom_values',
  'contact_notes',
  'conversations',
  'messages',
  'whatsapp_config',
  'message_templates',
  'pipelines',
  'pipeline_stages',
  'deals',
  'broadcasts',
  'broadcast_recipients',
  'automations',
  'automation_steps',
  'automation_logs',
  'automation_pending_executions',
  'message_reactions',
  'flows',
  'flow_nodes',
  'flow_runs',
  'flow_run_events',
  'accounts',
  'account_invitations',
]

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

const sb = createClient(url, key)
const missing = []
const ok = []

for (const table of REQUIRED_TABLES) {
  const { error } = await sb.from(table).select('id').limit(1)
  if (error?.code === 'PGRST205') missing.push(table)
  else if (error) missing.push(`${table} (${error.code}: ${error.message})`)
  else ok.push(table)
}

console.log(`\nSchema verification: ${ok.length}/${REQUIRED_TABLES.length} tables accessible`)

if (missing.length) {
  console.error('\nMissing or inaccessible tables:')
  for (const t of missing) console.error(`  - ${t}`)
  process.exit(1)
}

const { data: users, error: usersErr } = await sb.auth.admin.listUsers({ perPage: 5 })
if (usersErr) {
  console.error('Auth admin check failed:', usersErr.message)
  process.exit(1)
}

const { count: profileCount, error: profileErr } = await sb
  .from('profiles')
  .select('id', { head: true, count: 'exact' })

if (profileErr) {
  console.error('Profile check failed:', profileErr.message)
  process.exit(1)
}

console.log(`Auth users: ${users.users.length}, profiles: ${profileCount ?? 0}`)

if (users.users.length > 0 && (profileCount ?? 0) < users.users.length) {
  console.warn('Warning: some auth users are missing profiles — run backfill-existing-users.sql')
}

console.log('\nAll required tables exist. PGRST205 errors should be resolved.')
process.exit(0)
