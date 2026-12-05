import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getServerSupabase } from '@/lib/supabase/server'
import { APP_LABEL, authPartnerUrl, isShopeeApp, shopeeCreds, shopeeEnv } from '@/lib/shopee/server'
import { backToSettings, callbackUrl, STATE_COOKIE, STATE_MAX_AGE } from '@/lib/shopee/route-helpers'

/**
 * GET /api/shopee/connect/[app] — mulai otorisasi toko Shopee (app = shop | ads).
 * Cek sesi + editor (database) → simpan cookie state (httpOnly, 15 menit) → redirect ke halaman otorisasi Shopee.
 * Partner key hanya dipakai di server untuk menandatangani link.
 */
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }) {
  const { app } = await params
  if (!isShopeeApp(app)) return backToSettings(req, false, 'App Shopee tidak dikenal')

  const creds = shopeeCreds(app)
  if (!creds) return backToSettings(req, false, `Partner ID/Key app ${APP_LABEL[app]} belum diisi di server (Vercel env).`)

  let supabase: Awaited<ReturnType<typeof getServerSupabase>>
  try {
    supabase = await getServerSupabase()
  } catch (e) {
    return backToSettings(req, false, e instanceof Error ? e.message : 'Konfigurasi server belum lengkap')
  }
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(new URL('/login?next=/pengaturan', req.nextUrl.origin), { status: 303 })

  const editor = await supabase.schema('ads').rpc('is_settings_editor')
  if (editor.error || editor.data !== true) return backToSettings(req, false, 'Hanya admin Pengaturan yang bisa menghubungkan toko Shopee')

  const state = `${app}.${shopeeEnv()}.${randomBytes(16).toString('hex')}`
  const res = NextResponse.redirect(authPartnerUrl(creds, callbackUrl(req, app)), { status: 303 })
  res.headers.set('Cache-Control', 'no-store')
  res.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: req.nextUrl.protocol === 'https:',
    sameSite: 'lax', // ikut terkirim saat Shopee mengarahkan balik (navigasi GET top-level)
    path: '/api/shopee',
    maxAge: STATE_MAX_AGE,
  })
  return res
}
