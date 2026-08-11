import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const migrationsDir = path.join(root, 'supabase', 'migrations')
const outPath = path.join(root, 'supabase', 'apply-all-migrations.sql')

const files = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort((a, b) => a.localeCompare(b))

let sql = `-- Combined wacrm migrations (run once)\n-- Generated from ${files.length} files in supabase/migrations/\n`

for (const file of files) {
  sql += `\n-- ========== ${file} ==========\n`
  sql += fs.readFileSync(path.join(migrationsDir, file), 'utf8')
}

fs.writeFileSync(outPath, sql, 'utf8')
console.log(`Wrote ${outPath} (${sql.length} bytes, ${files.length} migrations)`)
