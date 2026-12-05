import { NextResponse, type NextRequest } from 'next/server'
import { getServerSupabase } from '@/lib/supabase/server'
import { APP_LABEL, getShopInfo, getTokenByCode, isShopeeApp, shopeeCreds, shopeeEnv } from '@/lib/shopee/server'
import { backToSettings, STATE_COOKIE } from '@/lib/shopee/route-helpers'

/**
 * GET /api/shopee/callback/[app]?code=...&shop_id=... — Shopee mengarahkan ke sini setelah toko menyetujui.
 *
 * Alur: cookie state cocok (dibuat /api/shopee/connect) → sesi user → tukar code jadi token (server) →
 * nama toko (opsional) → RPC ads.shopee_save_token (cek editor di database) → kembali ke Pengaturan.
 * Token tidak pernah dikirim ke browser / di-log.
 */
export const dynamic = 'force-dynamic'

const ID_RE = /^\d{1,20}$/

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }) {
  const { app } = await params
  const done = (ok: boolean, msg: string) => {
    const res = backToSettings(req, ok, msg)
    res.cookies.set(STATE_COOKIE, '', { path: '/api/shopee', maxAge: 0 })
    return res
  }
  if (!isShopeeApp(app)) return done(false, 'App Shopee tidak dikenal')

  const env = shopeeEnv()
  const state = req.cookies.get(STATE_COOKIE)?.value ?? ''
  if (!state.startsWith(`${app}.${env}.`)) {
    return done(false, 'Sesi otorisasi tidak ditemukan atau kedaluwarsa. Klik "Hubungkan toko" lagi dari halaman ini.')
  }

  const q = req.nextUrl.searchParams
  const code = q.get('code')?.trim() ?? ''
  const shopIdRaw = q.get('shop_id')?.trim() ?? ''
  if (!shopIdRaw && q.get('main_account_id')) {
    return done(false, 'Otorisasi lewat Main Account belum didukung. Login sebagai akun toko (bukan main account) lalu ulangi.')
  }
  if (!code || !ID_RE.test(shopIdRaw)) return done(false, 'Shopee tidak mengirim code / shop_id (otorisasi dibatalkan?)')
  const shopId = Number(shopIdRaw)

  const creds = shopeeCreds(app)
  if (!creds) return done(false, `Partner ID/Key app ${APP_LABEL[app]} belum diisi di server (Vercel env).`)

  let supabase: Awaited<ReturnType<typeof getServerSupabase>>
  try {
    supabase = await getServerSupabase()
  } catch (e) {
    return done(false, e instanceof Error ? e.message : 'Konfigurasi server belum lengkap')
  }
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(new URL('/login?next=/pengaturan', req.nextUrl.origin), { status: 303 })

  let token
  try {
    token = await getTokenByCode(creds, code, shopId)
  } catch (e) {
    return done(false, e instanceof Error ? e.message : 'Gagal mengambil token dari Shopee')
  }
  const info = await getShopInfo(creds, token.access_token, shopId)

  const saved = await supabase.schema('ads').rpc('shopee_save_token', {
    p_app: app,
    p_env: env,
    p_shop_id: shopId,
    p_shop_name: info.shop_name,
    p_region: info.region,
    p_access_token: token.access_token,
    p_refresh_token: token.refresh_token,
    p_expire_in: token.expire_in,
  })
  if (saved.error) {
    console.error('[shopee/callback] shopee_save_token gagal:', saved.error.message)
    return done(false, `Token didapat tapi gagal disimpan: ${saved.error.message}`)
  }

  const name = info.shop_name ? `"${info.shop_name}"` : `shop_id ${shopId}`
  return done(true, `Toko ${name} terhubung ke app ${APP_LABEL[app]} (${env}).`)
}
