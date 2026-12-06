'use client'

// Data halaman Shopee: baca public.shopee_daily (diisi Hermes, skill iklan-freca → shopee-sync).
// Terpisah dari data TikTok (ads_daily) — halaman lain tidak memakai file ini.
import { getSupabase } from '../supabase/client'
import type { Range } from '../data'

export type ShopeeRow = {
  date: string
  shop_id: number
  shop_name: string | null
  brand: string
  product: string
  orders: number
  units: number
  gmv: number
  spend: number
  ad_gmv: number
  ad_orders: number
  impressions: number
  clicks: number
  updated_at: string | null
}

export type ShopeeTotals = {
  orders: number
  units: number
  gmv: number
  spend: number
  adGmv: number
  adOrders: number
  impressions: number
  clicks: number
  /** GMV total ÷ spend */
  roas: number | null
  /** GMV iklan ÷ spend */
  adRoas: number | null
  /** spend ÷ order */
  cpr: number | null
  /** klik ÷ impresi × 100 */
  ctr: number | null
}

const COLS = 'date,shop_id,shop_name,brand,product,orders,units,gmv,spend,ad_gmv,ad_orders,impressions,clicks,updated_at'
const PAGE = 1000

const num = (v: unknown) => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

/** tabel belum dibuat (Hermes belum menjalankan migrate v1.2) */
export class ShopeeBelumSiap extends Error {}

export async function fetchShopeeRows(range: Range): Promise<ShopeeRow[]> {
  const sb = getSupabase()
  const out: ShopeeRow[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await sb
      .from('shopee_daily')
      .select(COLS)
      .gte('date', range.from)
      .lte('date', range.to)
      .order('date', { ascending: true })
      .order('shop_id', { ascending: true })
      .order('product', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01' || /shopee_daily/i.test(error.message ?? '')) {
        throw new ShopeeBelumSiap('Tabel data Shopee belum dibuat — minta Hermes menjalankan "Update v1.2" skill iklan-freca.')
      }
      throw error
    }
    const rows = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      date: String(r.date),
      shop_id: num(r.shop_id),
      shop_name: (r.shop_name as string | null) ?? null,
      brand: String(r.brand ?? ''),
      product: String(r.product ?? ''),
      orders: num(r.orders),
      units: num(r.units),
      gmv: num(r.gmv),
      spend: num(r.spend),
      ad_gmv: num(r.ad_gmv),
      ad_orders: num(r.ad_orders),
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      updated_at: (r.updated_at as string | null) ?? null,
    }))
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

export function sumShopee(rows: ShopeeRow[]): ShopeeTotals {
  const t = { orders: 0, units: 0, gmv: 0, spend: 0, adGmv: 0, adOrders: 0, impressions: 0, clicks: 0 }
  for (const r of rows) {
    t.orders += r.orders
    t.units += r.units
    t.gmv += r.gmv
    t.spend += r.spend
    t.adGmv += r.ad_gmv
    t.adOrders += r.ad_orders
    t.impressions += r.impressions
    t.clicks += r.clicks
  }
  return {
    ...t,
    roas: t.spend > 0 ? t.gmv / t.spend : null,
    adRoas: t.spend > 0 ? t.adGmv / t.spend : null,
    cpr: t.orders > 0 && t.spend > 0 ? t.spend / t.orders : null,
    ctr: t.impressions > 0 ? (t.clicks / t.impressions) * 100 : null,
  }
}

export type ShopTotals = ShopeeTotals & { shop_id: number; shop_name: string; brand: string }
export type ProductRow = ShopeeTotals & { key: string; product: string; shop_id: number; shop_name: string }
export type DayRow = ShopeeTotals & { date: string }

function groupBy<K>(rows: ShopeeRow[], key: (r: ShopeeRow) => K): Map<K, ShopeeRow[]> {
  const m = new Map<K, ShopeeRow[]>()
  for (const r of rows) {
    const k = key(r)
    const a = m.get(k)
    if (a) a.push(r)
    else m.set(k, [r])
  }
  return m
}

export function byShop(rows: ShopeeRow[]): ShopTotals[] {
  return [...groupBy(rows, (r) => r.shop_id).entries()]
    .map(([shop_id, rs]) => ({
      shop_id,
      shop_name: rs.find((r) => r.shop_name)?.shop_name ?? `Toko ${shop_id}`,
      brand: rs[0].brand,
      ...sumShopee(rs),
    }))
    .sort((a, b) => b.gmv - a.gmv)
}

export function byProduct(rows: ShopeeRow[]): ProductRow[] {
  return [...groupBy(rows, (r) => `${r.shop_id}|${r.product}`).entries()].map(([key, rs]) => ({
    key,
    product: rs[0].product,
    shop_id: rs[0].shop_id,
    shop_name: rs.find((r) => r.shop_name)?.shop_name ?? `Toko ${rs[0].shop_id}`,
    ...sumShopee(rs),
  }))
}

export function byDay(rows: ShopeeRow[], days: string[]): DayRow[] {
  const m = groupBy(rows, (r) => r.date)
  return days.map((date) => ({ date, ...sumShopee(m.get(date) ?? []) }))
}

/** waktu data terakhir diperbarui Hermes */
export function lastUpdated(rows: ShopeeRow[]): string | null {
  let max: string | null = null
  for (const r of rows) if (r.updated_at && (!max || r.updated_at > max)) max = r.updated_at
  return max
}
