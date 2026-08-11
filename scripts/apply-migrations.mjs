import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import pg from 'pg'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
config({ path: path.join(root, '.env.local') })

const migrationsDir = path.join(root, 'supabase', 'migrations')
const backfillPath = path.join(root, 'supabase', 'backfill-existing-users.sql')
const combinedPath = path.join(root, 'supabase', 'apply-all-migrations.sql')

function projectRef() {
  if (process.env.SUPABASE_PROJECT_REF) return process.env.SUPABASE_PROJECT_REF
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const match = url.match(/https:\/\/([^.]+)\.supabase\.co/)
  return match?.[1] ?? null
}

function migrationFiles() {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b))
    .map((f) => path.join(migrationsDir, f))
}

async function runViaManagementApi(token, ref, sql, label) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: sql }),
  })

  const body = await res.text()
  if (!res.ok) {
    throw new Error(`${label} failed (${res.status}): ${body.slice(0, 800)}`)
  }
}

async function applyWithAccessToken(token, ref) {
  console.log(`Applying ${migrationFiles().length} migrations via Supabase Management API...`)
  for (const file of migrationFiles()) {
    const name = path.basename(file)
    console.log(`  → ${name}`)
    const sql = fs.readFileSync(file, 'utf8')
    await runViaManagementApi(token, ref, sql, name)
  }

  if (fs.existsSync(backfillPath)) {
    console.log('  → backfill-existing-users.sql')
    await runViaManagementApi(token, ref, fs.readFileSync(backfillPath, 'utf8'), 'backfill')
  }
}

async function applyWithDatabaseUrl(databaseUrl) {
  const client = new pg.Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  })

  await client.connect()

  try {
    if (!fs.existsSync(combinedPath)) {
      const gen = spawnSync(process.execPath, [path.join(root, 'scripts', 'generate-combined-migration.mjs')], {
        cwd: root,
        stdio: 'inherit',
      })
      if (gen.status !== 0) process.exit(gen.status ?? 1)
    }

    console.log('Applying combined migrations via direct Postgres connection...')
    await client.query(fs.readFileSync(combinedPath, 'utf8'))

    if (fs.existsSync(backfillPath)) {
      console.log('Backfilling existing auth users...')
      await client.query(fs.readFileSync(backfillPath, 'utf8'))
    }
  } finally {
    await client.end()
  }
}

const ref = projectRef()
const accessToken = process.env.SUPABASE_ACCESS_TOKEN
const databaseUrl = process.env.DATABASE_URL

try {
  if (accessToken && ref) {
    await applyWithAccessToken(accessToken, ref)
  } else if (databaseUrl) {
    await applyWithDatabaseUrl(databaseUrl)
  } else {
    console.error(`
Cannot create database tables with the Supabase URL/anon/service keys alone.
Postgres DDL requires a separate credential (this is a Supabase security limit).

Add ONE line to .env.local, then run:  npm run setup

  Option A (recommended — no database password):
    SUPABASE_ACCESS_TOKEN=<from https://supabase.com/dashboard/account/tokens>

  Option B (direct Postgres URI):
    DATABASE_URL=<from Project Settings → Database → Connection string>

Project ref detected: ${ref ?? 'unknown'}
Migration files ready: ${migrationFiles().length} in supabase/migrations/
`)
    process.exit(1)
  }

  console.log('\nMigrations applied successfully.')
} catch (err) {
  console.error('\nMigration failed:', err.message)
  process.exit(1)
}
