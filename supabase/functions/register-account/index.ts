import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json'
    }
  })
}

function resolveServiceKey(): string {
  const secretKeysRaw = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (secretKeysRaw) {
    try {
      const parsed = JSON.parse(secretKeysRaw) as Record<string, string>
      if (parsed.default) return parsed.default
      const first = Object.values(parsed)[0]
      if (first) return first
    } catch {
      // Fall back to SUPABASE_SERVICE_ROLE_KEY
    }
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
}

function buildSlug(name: string): string {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'purple-bee-stall'
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 5)
  return `${base}-${suffix}`
}

function generateJoinCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  let code = 'PB-'
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length]
  }
  return code
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  try {
    const body = (await req.json()) as {
      fullName?: string
      email?: string
      password?: string
      mode?: 'create' | 'join'
      storeName?: string
      location?: string
      joinCode?: string
    }

    const fullName = (body.fullName ?? '').trim()
    const email = (body.email ?? '').trim().toLowerCase()
    const password = body.password ?? ''
    const mode = body.mode === 'join' ? 'join' : 'create'
    const storeName = (body.storeName ?? '').trim()
    const location = (body.location ?? '').trim()
    const joinCode = (body.joinCode ?? '').trim().toUpperCase()

    if (fullName.length < 2) {
      return jsonResponse({ error: 'Please enter your name (at least 2 characters).' }, 400)
    }
    if (!email || !email.includes('@') || !email.includes('.') || email.includes(' ')) {
      return jsonResponse({ error: 'Please enter a valid email address.' }, 400)
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      return jsonResponse({ error: 'Password must be between 6 and 128 characters.' }, 400)
    }
    if (mode === 'create' && storeName.length < 2) {
      return jsonResponse({ error: 'Store name must be at least 2 characters.' }, 400)
    }
    if (mode === 'join' && joinCode.length < 4) {
      return jsonResponse({ error: 'Please enter a valid Store Join Code.' }, 400)
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceKey = resolveServiceKey()
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: 'Server authentication environment is not configured.' }, 500)
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    })

    let targetJoinStore: { id: string; name: string } | null = null
    if (mode === 'join') {
      const { data: existingStore, error: findErr } = await supabaseAdmin
        .from('stores')
        .select('id, name')
        .ilike('join_code', joinCode)
        .maybeSingle()

      if (findErr || !existingStore) {
        return jsonResponse(
          { error: 'Invalid store join code. Please ask the store owner for the current code.' },
          400
        )
      }
      targetJoinStore = existingStore
    }

    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName
      }
    })

    if (createError || !created.user) {
      const msg = (createError?.message ?? 'Could not create account').toLowerCase()
      if (msg.includes('already') || msg.includes('exists') || msg.includes('registered')) {
        return jsonResponse(
          { error: 'An account with this email already exists. Please sign in instead.' },
          409
        )
      }
      return jsonResponse({ error: createError?.message ?? 'Account creation failed.' }, 400)
    }

    const userId = created.user.id

    try {
      const { error: profileErr } = await supabaseAdmin.from('profiles').upsert({
        id: userId,
        full_name: fullName,
        email
      })
      if (profileErr) throw new Error(profileErr.message)

      if (mode === 'create') {
        let newStoreId: string | null = null
        let lastErr: string | null = null

        for (let attempt = 0; attempt < 5; attempt++) {
          const { data: storeRow, error: storeErr } = await supabaseAdmin
            .from('stores')
            .insert({
              name: storeName,
              slug: buildSlug(storeName),
              location: location || null,
              currency_symbol: '₹',
              join_code: generateJoinCode(),
              allow_keeper_catalog_edit: false
            })
            .select('id')
            .single()

          if (!storeErr && storeRow) {
            newStoreId = storeRow.id
            break
          }
          lastErr = storeErr?.message ?? 'Store creation failed'
        }

        if (!newStoreId) {
          throw new Error(lastErr ?? 'Could not allocate store')
        }

        const { error: memberErr } = await supabaseAdmin.from('store_members').insert({
          store_id: newStoreId,
          user_id: userId,
          role: 'Owner',
          is_active: true
        })
        if (memberErr) throw new Error(memberErr.message)

        return jsonResponse({ ok: true, storeId: newStoreId, storeName }, 201)
      }

      const { error: joinErr } = await supabaseAdmin.from('store_members').insert({
        store_id: targetJoinStore!.id,
        user_id: userId,
        role: 'Keeper',
        is_active: true
      })
      if (joinErr) throw new Error(joinErr.message)

      return jsonResponse(
        { ok: true, storeId: targetJoinStore!.id, storeName: targetJoinStore!.name },
        201
      )
    } catch (dbErr) {
      await supabaseAdmin.auth.admin.deleteUser(userId).catch(() => null)
      return jsonResponse(
        { error: dbErr instanceof Error ? dbErr.message : 'Store initialization failed.' },
        500
      )
    }
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Invalid request payload.' },
      400
    )
  }
})
