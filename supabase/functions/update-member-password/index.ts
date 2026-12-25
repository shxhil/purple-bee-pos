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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!token) {
      return jsonResponse({ error: 'Authentication required.' }, 401)
    }

    const body = (await req.json()) as {
      storeId?: string
      targetUserId?: string
      newPassword?: string
    }

    const storeId = (body.storeId ?? '').trim()
    const targetUserId = (body.targetUserId ?? '').trim()
    const newPassword = body.newPassword ?? ''

    if (!storeId || !targetUserId) {
      return jsonResponse({ error: 'Store ID and target account ID are required.' }, 400)
    }
    if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
      return jsonResponse({ error: 'Password must be between 6 and 128 characters.' }, 400)
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceKey = resolveServiceKey()
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: 'Server authentication environment is not configured.' }, 500)
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    })

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token)
    if (userErr || !userData.user) {
      return jsonResponse({ error: 'Invalid or expired session. Please sign in again.' }, 401)
    }

    const callerId = userData.user.id

    // Verify caller is an active Owner of the store
    const { data: callerMember, error: callerErr } = await supabaseAdmin
      .from('store_members')
      .select('role, is_active')
      .eq('store_id', storeId)
      .eq('user_id', callerId)
      .maybeSingle()

    if (callerErr || !callerMember || !callerMember.is_active || callerMember.role !== 'Owner') {
      return jsonResponse({ error: 'Only an active store Owner can change another account password.' }, 403)
    }

    // Verify target user belongs to the same store and is not another Owner
    const { data: targetMember, error: targetErr } = await supabaseAdmin
      .from('store_members')
      .select('role, is_active')
      .eq('store_id', storeId)
      .eq('user_id', targetUserId)
      .maybeSingle()

    if (targetErr || !targetMember) {
      return jsonResponse({ error: 'Target account was not found in this store.' }, 404)
    }

    if (targetMember.role === 'Owner' && targetUserId !== callerId) {
      return jsonResponse(
        { error: 'For security, another Owner must change their own password from their account.' },
        403
      )
    }

    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
      password: newPassword
    })

    if (updateErr) {
      return jsonResponse({ error: updateErr.message || 'Unable to update password.' }, 400)
    }

    return jsonResponse({ ok: true })
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Invalid request payload.' },
      400
    )
  }
})
