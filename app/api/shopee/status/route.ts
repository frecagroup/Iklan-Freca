import { NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase/server'
import { SHOPEE_APPS, shopeeCreds, shopeeEnv } from '@/lib/shopee/server'

/** GET /api/shopee/status — lingkungan (sandbox/live) & app mana yang Partner ID/Key-nya sudah diisi. Tanpa rahasia. */
export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await getServerSupabase().catch(() => null)
  const user = supabase ? (await supabase.auth.getUser()).data.user : null
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const configured = Object.fromEntries(SHOPEE_APPS.map((a) => [a, shopeeCreds(a) !== null]))
  return NextResponse.json({ env: shopeeEnv(), configured }, { headers: { 'Cache-Control': 'no-store' } })
}
