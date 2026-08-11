import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
config({ path: path.join(root, '.env.local') })

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !key) {
  console.error('Missing Supabase env vars in .env.local')
  process.exit(1)
}

const sb = createClient(url, key)

const { data: usersData, error: usersErr } = await sb.auth.admin.listUsers({ perPage: 1000 })
if (usersErr) {
  console.error('Failed to list auth users:', usersErr.message)
  process.exit(1)
}

const users = usersData.users
let created = 0

for (const user of users) {
  const { data: existing } = await sb.from('profiles').select('id').eq('user_id', user.id).maybeSingle()
  if (existing) continue

  const fullName = (user.user_metadata?.full_name ?? user.raw_user_meta_data?.full_name ?? '') || ''
  const accountName = fullName || user.email || 'My account'

  const { data: account, error: accountErr } = await sb
    .from('accounts')
    .insert({ name: accountName, owner_user_id: user.id })
    .select('id')
    .single()

  if (accountErr) {
    console.error(`Failed to create account for ${user.email}:`, accountErr.message)
    process.exit(1)
  }

  const { error: profileErr } = await sb.from('profiles').insert({
    user_id: user.id,
    full_name: fullName,
    email: user.email ?? '',
    account_id: account.id,
    account_role: 'owner',
  })

  if (profileErr) {
    console.error(`Failed to create profile for ${user.email}:`, profileErr.message)
    process.exit(1)
  }

  console.log(`Created account + profile for ${user.email}`)
  created++
}

console.log(created ? `\nBackfill complete (${created} user(s)).` : '\nAll users already have profiles.')
