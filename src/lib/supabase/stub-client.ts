import type { SupabaseClient, User } from '@supabase/supabase-js'

/**
 * Offline stub for Supabase when NEXT_PUBLIC_DISABLE_AUTH=true.
 * In-memory tables so insert → select flows (e.g. pipeline seed) work
 * without network / API keys.
 */

export const STUB_USER_ID = '00000000-0000-4000-8000-000000000001'

const STUB_USER = {
  id: STUB_USER_ID,
  email: 'guest@localhost',
  app_metadata: {},
  user_metadata: {},
  aud: 'authenticated',
  created_at: '2020-01-01T00:00:00.000Z',
} as User

type Row = Record<string, unknown>

/** Module-level store shared across browser + server stub singletons. */
const tables = new Map<string, Row[]>()

function tableRows(name: string): Row[] {
  let rows = tables.get(name)
  if (!rows) {
    rows = []
    tables.set(name, rows)
  }
  return rows
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `stub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function ensureRowIds(input: Row | Row[]): Row[] {
  const list = Array.isArray(input) ? input : [input]
  const now = new Date().toISOString()
  return list.map((row) => ({
    ...row,
    id: typeof row.id === 'string' ? row.id : newId(),
    created_at: row.created_at ?? now,
    updated_at: row.updated_at ?? now,
  }))
}

type QueryResult = {
  data: unknown
  error: null
  count: number
  status: number
  statusText: string
}

function ok(data: unknown, count?: number): QueryResult {
  const c =
    count ??
    (Array.isArray(data) ? data.length : data == null ? 0 : 1)
  return { data, error: null, count: c, status: 200, statusText: 'OK' }
}

type Filter = { column: string; op: 'eq' | 'neq' | 'gte' | 'lt' | 'in'; value: unknown }

type BuilderState = {
  table: string
  filters: Filter[]
  orderCol: string | null
  orderAsc: boolean
  limitN: number | null
  pendingInsert: Row[] | null
  pendingUpdate: Row | null
  pendingDelete: boolean
  wantSingle: boolean
  wantMaybeSingle: boolean
  head: boolean
}

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    const v = row[f.column]
    switch (f.op) {
      case 'eq':
        return v === f.value
      case 'neq':
        return v !== f.value
      case 'gte':
        return String(v) >= String(f.value)
      case 'lt':
        return String(v) < String(f.value)
      case 'in':
        return Array.isArray(f.value) && f.value.includes(v)
      default:
        return true
    }
  })
}

function resolveBuilder(state: BuilderState): QueryResult {
  const rows = tableRows(state.table)

  if (state.pendingInsert) {
    const inserted = ensureRowIds(state.pendingInsert)
    rows.push(...inserted)
    if (state.wantSingle || state.wantMaybeSingle) {
      return ok(inserted[0] ?? null)
    }
    return ok(inserted)
  }

  if (state.pendingUpdate) {
        const updated: Row[] = []
    for (let i = 0; i < rows.length; i++) {
      if (matches(rows[i], state.filters)) {
        rows[i] = { ...rows[i], ...state.pendingUpdate, updated_at: new Date().toISOString() }
        updated.push(rows[i])
      }
    }
    if (state.wantSingle || state.wantMaybeSingle) {
      return ok(updated[0] ?? null)
    }
    return ok(updated)
  }

  if (state.pendingDelete) {
    const kept: Row[] = []
    let removed = 0
    for (const row of rows) {
      if (matches(row, state.filters)) removed++
      else kept.push(row)
    }
    tables.set(state.table, kept)
    return ok(null, removed)
  }

  // SELECT
  let result = rows.filter((r) => matches(r, state.filters))
  if (state.orderCol) {
    const col = state.orderCol
    const asc = state.orderAsc
    result = [...result].sort((a, b) => {
      const av = a[col]
      const bv = b[col]
      if (av === bv) return 0
      if (av == null) return 1
      if (bv == null) return -1
      const cmp = String(av) < String(bv) ? -1 : 1
      return asc ? cmp : -cmp
    })
  }
  if (state.limitN != null) {
    result = result.slice(0, state.limitN)
  }

  if (state.head) {
    return ok(null, result.length)
  }
  if (state.wantSingle || state.wantMaybeSingle) {
    return ok(result[0] ?? null)
  }
  return ok(result)
}

function createQueryBuilder(table: string): unknown {
  const state: BuilderState = {
    table,
    filters: [],
    orderCol: null,
    orderAsc: true,
    limitN: null,
    pendingInsert: null,
    pendingUpdate: null,
    pendingDelete: false,
    wantSingle: false,
    wantMaybeSingle: false,
    head: false,
  }

  const builder: Record<string | symbol, unknown> = {}

  const proxy = new Proxy(builder, {
    get(_target, prop) {
      if (prop === 'then') {
        return (
          onFulfilled?: (value: QueryResult) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) => Promise.resolve(resolveBuilder(state)).then(onFulfilled, onRejected)
      }

      if (prop === 'single') {
        return () => {
          state.wantSingle = true
          return proxy
        }
      }

      if (prop === 'maybeSingle') {
        return () => {
          state.wantMaybeSingle = true
          return proxy
        }
      }

      if (prop === 'throwOnError') {
        return () => proxy
      }

      if (typeof prop === 'symbol') {
        if (prop === Symbol.toStringTag) return 'StubQueryBuilder'
        return undefined
      }

      const key = String(prop)

      return (...args: unknown[]) => {
        switch (key) {
          case 'select': {
            // detect { count: 'exact', head: true }
            const opts = args[1] as { head?: boolean; count?: string } | undefined
            if (opts?.head) state.head = true
            return proxy
          }
          case 'insert': {
            const payload = args[0]
            state.pendingInsert = Array.isArray(payload)
              ? (payload as Row[])
              : [payload as Row]
            return proxy
          }
          case 'upsert': {
            const payload = args[0]
            state.pendingInsert = Array.isArray(payload)
              ? (payload as Row[])
              : [payload as Row]
            return proxy
          }
          case 'update': {
            state.pendingUpdate = (args[0] as Row) ?? {}
            return proxy
          }
          case 'delete': {
            state.pendingDelete = true
            return proxy
          }
          case 'eq': {
            state.filters.push({ column: String(args[0]), op: 'eq', value: args[1] })
            return proxy
          }
          case 'neq': {
            state.filters.push({ column: String(args[0]), op: 'neq', value: args[1] })
            return proxy
          }
          case 'gte': {
            state.filters.push({ column: String(args[0]), op: 'gte', value: args[1] })
            return proxy
          }
          case 'lt': {
            state.filters.push({ column: String(args[0]), op: 'lt', value: args[1] })
            return proxy
          }
          case 'in': {
            state.filters.push({ column: String(args[0]), op: 'in', value: args[1] })
            return proxy
          }
          case 'order': {
            state.orderCol = String(args[0])
            const opts = args[1] as { ascending?: boolean } | undefined
            state.orderAsc = opts?.ascending !== false
            return proxy
          }
          case 'limit': {
            state.limitN = Number(args[0])
            return proxy
          }
          default:
            // ignore unknown filters (ilike, or, etc.) — still chainable
            return proxy
        }
      }
    },
  })

  return proxy
}

function createAuthStub() {
  return {
    getSession: async () => ({
      data: {
        session: {
          access_token: 'stub',
          refresh_token: 'stub',
          expires_in: 3600,
          token_type: 'bearer',
          user: STUB_USER,
        },
      },
      error: null,
    }),
    getUser: async () => ({
      data: { user: STUB_USER },
      error: null,
    }),
    signOut: async () => ({ error: null }),
    signInWithPassword: async () => ({
      data: { user: STUB_USER, session: null },
      error: null,
    }),
    signUp: async () => ({
      data: { user: STUB_USER, session: null },
      error: null,
    }),
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    updateUser: async () => ({ data: { user: STUB_USER }, error: null }),
    onAuthStateChange: () => ({
      data: {
        subscription: {
          id: 'stub',
          callback: () => {},
          unsubscribe: () => {},
        },
      },
    }),
  }
}

function createChannelStub() {
  const channel: Record<string, unknown> = {}
  const proxy = new Proxy(channel, {
    get(_t, prop) {
      if (prop === 'subscribe') {
        return (cb?: (status: string) => void) => {
          cb?.('SUBSCRIBED')
          return proxy
        }
      }
      if (prop === 'unsubscribe') {
        return async () => 'ok'
      }
      return () => proxy
    },
  })
  return proxy
}

let stubSingleton: SupabaseClient | undefined

export function getStubClient(): SupabaseClient {
  if (stubSingleton) return stubSingleton

  const client = {
    from: (table: string) => createQueryBuilder(table),
    schema: (_schema: string) => ({
      from: (table: string) => createQueryBuilder(table),
    }),
    rpc: async () => ok([]),
    auth: createAuthStub(),
    channel: (_name: string) => createChannelStub(),
    removeChannel: async () => 'ok',
    getChannels: () => [],
    realtime: {
      connect: () => {},
      disconnect: () => {},
    },
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: null }),
        download: async () => ({ data: null, error: null }),
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
        remove: async () => ({ data: null, error: null }),
      }),
    },
  }

  stubSingleton = client as unknown as SupabaseClient
  return stubSingleton
}
