import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import type { ShopeeApp } from './server'

export const STATE_COOKIE = 'shopee_oauth'
export const STATE_MAX_AGE = 15 * 60 // detik

/** Basis URL redirect (harus satu domain dengan "Redirect URL Domain" di console Shopee) */
export function redirectBase(req: NextRequest): string {
  const fromEnv = process.env.SHOPEE_REDIRECT_BASE?.trim()
  return (fromEnv || req.nextUrl.origin).replace(/\/+$/, '')
}

export function callbackUrl(req: NextRequest, app: ShopeeApp): string {
  return `${redirectBase(req)}/api/shopee/callback/${app}`
}

/** Kembali ke Pengaturan → tab Shopee dengan pesan hasil */
export function backToSettings(req: NextRequest, ok: boolean, message: string) {
  const to = new URL('/pengaturan', req.nextUrl.origin)
  to.searchParams.set('tab', 'shopee')
  to.searchParams.set('shopee', ok ? 'ok' : 'error')
  to.searchParams.set('msg', message.slice(0, 300))
  const res = NextResponse.redirect(to, { status: 303 })
  res.headers.set('Cache-Control', 'no-store')
  return res
}
