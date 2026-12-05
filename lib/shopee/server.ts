import 'server-only'
import { createHmac } from 'node:crypto'

/**
 * Shopee Open Platform v2 — HANYA dipakai di server (API route).
 * Partner key tidak pernah dikirim ke browser dan tidak pernah di-log.
 *
 * Dua app di console Shopee:
 *   shop = "Freca Shopee App"  (Seller In House System: order, produk, stok)
 *   ads  = "Freca Shopee Ads"  (Ads Service: data iklan Shopee)
 *
 * Env (server only, tanpa NEXT_PUBLIC_):
 *   SHOPEE_ENV                 sandbox | live        (default sandbox)
 *   SHOPEE_HOST                opsional, timpa host API
 *   SHOPEE_SHOP_PARTNER_ID / SHOPEE_SHOP_PARTNER_KEY
 *   SHOPEE_ADS_PARTNER_ID  / SHOPEE_ADS_PARTNER_KEY
 */

export type ShopeeApp = 'shop' | 'ads'
export type ShopeeEnv = 'sandbox' | 'live'

export const SHOPEE_APPS: ShopeeApp[] = ['shop', 'ads']
export const APP_LABEL: Record<ShopeeApp, string> = { shop: 'Order & Produk', ads: 'Iklan Shopee' }

const HOSTS: Record<ShopeeEnv, string> = {
  sandbox: 'https://openplatform.sandbox.test-stable.shopee.sg',
  live: 'https://partner.shopeemobile.com',
}
const TIMEOUT_MS = 20_000

export function isShopeeApp(v: string | null | undefined): v is ShopeeApp {
  return v === 'shop' || v === 'ads'
}

export function shopeeEnv(): ShopeeEnv {
  return process.env.SHOPEE_ENV?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox'
}

function host(): string {
  const h = process.env.SHOPEE_HOST?.trim()
  return (h || HOSTS[shopeeEnv()]).replace(/\/+$/, '')
}

type Creds = { partnerId: number; partnerKey: string }

/** null bila env app ini belum diisi */
export function shopeeCreds(app: ShopeeApp): Creds | null {
  const prefix = app === 'shop' ? 'SHOPEE_SHOP' : 'SHOPEE_ADS'
  const id = Number(process.env[`${prefix}_PARTNER_ID`]?.trim())
  const key = process.env[`${prefix}_PARTNER_KEY`]?.trim()
  if (!Number.isSafeInteger(id) || id <= 0 || !key) return null
  return { partnerId: id, partnerKey: key }
}

/** sign = hex(HMAC-SHA256(partner_key, partner_id + path + timestamp [+ access_token + shop_id])) */
export function shopeeSign(partnerKey: string, base: string): string {
  return createHmac('sha256', partnerKey).update(base).digest('hex')
}

const now = () => Math.floor(Date.now() / 1000)

/** Link halaman otorisasi toko di Shopee. redirect harus satu domain dengan "Redirect URL Domain" app. */
export function authPartnerUrl(c: Creds, redirect: string): string {
  const path = '/api/v2/shop/auth_partner'
  const ts = now()
  const u = new URL(host() + path)
  u.searchParams.set('partner_id', String(c.partnerId))
  u.searchParams.set('timestamp', String(ts))
  u.searchParams.set('sign', shopeeSign(c.partnerKey, `${c.partnerId}${path}${ts}`))
  u.searchParams.set('redirect', redirect)
  return u.toString()
}

type ShopeeJson = Record<string, unknown> & { error?: string; message?: string; request_id?: string }

async function call(url: string, init: RequestInit): Promise<ShopeeJson> {
  let res: Response
  try {
    res = await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    throw new Error(timeout ? 'Shopee tidak merespons (timeout)' : 'Gagal menghubungi Shopee')
  }
  const json = (await res.json().catch(() => null)) as ShopeeJson | null
  if (!json) throw new Error(`Shopee merespons HTTP ${res.status} tanpa JSON`)
  if (json.error) throw new Error(`Shopee: ${json.error}${json.message ? ` — ${json.message}` : ''}`)
  if (!res.ok) throw new Error(`Shopee merespons HTTP ${res.status}`)
  return json
}

export type TokenResult = { access_token: string; refresh_token: string; expire_in: number }

/** Tukar code (dari redirect otorisasi) jadi access_token + refresh_token */
export async function getTokenByCode(c: Creds, code: string, shopId: number): Promise<TokenResult> {
  const path = '/api/v2/auth/token/get'
  const ts = now()
  const u = new URL(host() + path)
  u.searchParams.set('partner_id', String(c.partnerId))
  u.searchParams.set('timestamp', String(ts))
  u.searchParams.set('sign', shopeeSign(c.partnerKey, `${c.partnerId}${path}${ts}`))
  const json = await call(u.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, shop_id: shopId, partner_id: c.partnerId }),
  })
  const access = typeof json.access_token === 'string' ? json.access_token : ''
  const refresh = typeof json.refresh_token === 'string' ? json.refresh_token : ''
  if (!access || !refresh) throw new Error('Shopee tidak mengirim token')
  const exp = Number(json.expire_in)
  return { access_token: access, refresh_token: refresh, expire_in: Number.isFinite(exp) && exp > 0 ? exp : 14400 }
}

/** Nama & region toko (opsional — kegagalan tidak menggagalkan koneksi) */
export async function getShopInfo(c: Creds, accessToken: string, shopId: number): Promise<{ shop_name: string | null; region: string | null }> {
  const path = '/api/v2/shop/get_shop_info'
  const ts = now()
  const u = new URL(host() + path)
  u.searchParams.set('partner_id', String(c.partnerId))
  u.searchParams.set('timestamp', String(ts))
  u.searchParams.set('access_token', accessToken)
  u.searchParams.set('shop_id', String(shopId))
  u.searchParams.set('sign', shopeeSign(c.partnerKey, `${c.partnerId}${path}${ts}${accessToken}${shopId}`))
  try {
    const json = await call(u.toString(), { method: 'GET' })
    return {
      shop_name: typeof json.shop_name === 'string' ? json.shop_name : null,
      region: typeof json.region === 'string' ? json.region : null,
    }
  } catch {
    return { shop_name: null, region: null }
  }
}
