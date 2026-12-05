'use client'

// Koneksi toko Shopee untuk tab Pengaturan → Shopee.
// Daftar & putus koneksi lewat RPC ads.* (hanya editor, tanpa token). Hubungkan lewat /api/shopee/connect/[app].
import { getSupabase } from '../supabase/client'

export type ShopeeApp = 'shop' | 'ads'
export type ShopeeEnv = 'sandbox' | 'live'

export const SHOPEE_APPS: ShopeeApp[] = ['shop', 'ads']
export const APP_INFO: Record<ShopeeApp, { label: string; app: string; desc: string }> = {
  shop: { label: 'Order & Produk', app: 'Freca Shopee App', desc: 'Order, produk, stok & laporan toko' },
  ads: { label: 'Iklan Shopee', app: 'Freca Shopee Ads', desc: 'Spend, klik, order & ROAS iklan Shopee' },
}

export type ShopeeConnection = {
  app: ShopeeApp
  env: ShopeeEnv
  shop_id: number
  shop_name: string | null
  region: string | null
  status: 'ok' | 'error'
  last_error: string | null
  access_expires_at: string
  refresh_expires_at: string
  connected_by: string | null
  connected_at: string
  refreshed_at: string | null
}

export type ShopeeStatus = { env: ShopeeEnv; configured: Record<ShopeeApp, boolean> }

export async function fetchShopee(): Promise<{ status: ShopeeStatus; connections: ShopeeConnection[] }> {
  const [statusRes, conn] = await Promise.all([
    fetch('/api/shopee/status', { cache: 'no-store' }),
    getSupabase().schema('ads').rpc('shopee_connections'),
  ])
  if (!statusRes.ok) throw new Error(`Status Shopee gagal dimuat (HTTP ${statusRes.status})`)
  if (conn.error) {
    if (/shopee_connections/i.test(conn.error.message) && /(could not find|does not exist)/i.test(conn.error.message)) {
      throw new Error('Database belum di-update untuk Shopee — minta Hermes menjalankan "Update v1.0" skill iklan-freca.')
    }
    throw conn.error
  }
  const connections = ((conn.data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...(r as unknown as ShopeeConnection),
    shop_id: Number(r.shop_id),
  }))
  return { status: (await statusRes.json()) as ShopeeStatus, connections }
}

export async function disconnectShopee(app: ShopeeApp, env: ShopeeEnv, shopId: number): Promise<boolean> {
  const { data, error } = await getSupabase().schema('ads').rpc('shopee_disconnect', { p_app: app, p_env: env, p_shop_id: shopId })
  if (error) throw error
  return data === true
}
