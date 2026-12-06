'use client'

// Data halaman Shopee: baca public.shopee_daily (diisi Hermes, skill iklan-freca → shopee-sync).
// Terpisah dari data TikTok (ads_daily) — halaman lain tidak memakai file ini.
import { getSupabase } from '../supabase/client'
import type { Range } from '../data'
import { NPM_THRESHOLD } from '../metrics'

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
  /** GMV setelah potongan Shopee (null = baris lama sebelum v1.4) */
  net_revenue: number | null
  hpp_total: number
  hpp_missing_units: number
  /** net_revenue − HPP − spend (null = baris lama sebelum v1.4) */
  profit: number | null
  fee_pct: number | null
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
  netRevenue: number
  hpp: number
  /** unit terjual yang belum ada HPP-nya di master → profit terlalu tinggi */
  hppMissingUnits: number
  profit: number
  /** profit ÷ spend */
  poas: number | null
  /** profit ÷ GMV × 100 */
  npm: number | null
  /** profit ÷ order */
  marginPerOrder: number | null
  /** potongan Shopee ÷ GMV × 100 */
  feePct: number | null
  /** ada baris tanpa hitungan profit (data lama / belum sync ulang) */
  profitGap: boolean
  /** minimal satu baris sudah dihitung profitnya */
  profitKnown: boolean
  /** internal */
  _profitRows: number
  /** internal: dasar % potongan Shopee */
  _feeGmv: number
  _feeAmt: number
}

const COLS_DASAR = 'date,shop_id,shop_name,brand,product,orders,units,gmv,spend,ad_gmv,ad_orders,impressions,clicks,updated_at'
const COLS_PROFIT = ',net_revenue,hpp_total,hpp_missing_units,profit,fee_pct'
const PAGE = 1000

const num = (v: unknown) => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

/** tabel belum dibuat (Hermes belum menjalankan migrate v1.2) */
export class ShopeeBelumSiap extends Error {}

export async function fetchShopeeRows(range: Range): Promise<ShopeeRow[]> {
  try {
    return await fetchWith(range, COLS_DASAR + COLS_PROFIT)
  } catch (e) {
    // kolom profit belum ada (Hermes belum menjalankan Update v1.4) → tampilkan tanpa profit
    if ((e as { code?: string })?.code === '42703') return fetchWith(range, COLS_DASAR)
    throw e
  }
}

async function fetchWith(range: Range, cols: string): Promise<ShopeeRow[]> {
  const sb = getSupabase()
  const out: ShopeeRow[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await sb
      .from('shopee_daily')
      .select(cols)
      .gte('date', range.from)
      .lte('date', range.to)
      .order('date', { ascending: true })
      .order('shop_id', { ascending: true })
      .order('product', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (error) {
      if (error.code === '42703') throw error
      if (error.code === 'PGRST205' || error.code === '42P01' || /shopee_daily/i.test(error.message ?? '')) {
        throw new ShopeeBelumSiap('Tabel data Shopee belum dibuat — minta Hermes menjalankan "Update v1.2" skill iklan-freca.')
      }
      throw error
    }
    const rows = ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => ({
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
      net_revenue: numOrNull(r.net_revenue),
      hpp_total: num(r.hpp_total),
      hpp_missing_units: num(r.hpp_missing_units),
      profit: numOrNull(r.profit),
      fee_pct: numOrNull(r.fee_pct),
      updated_at: (r.updated_at as string | null) ?? null,
    }))
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

type Base = {
  orders: number
  units: number
  gmv: number
  spend: number
  adGmv: number
  adOrders: number
  impressions: number
  clicks: number
  netRevenue: number
  hpp: number
  hppMissingUnits: number
  profit: number
  /** GMV & potongan dari baris yang sudah dihitung profitnya (untuk % potongan Shopee) */
  feeGmv: number
  feeAmt: number
  profitGap: boolean
  profitRows: number
}

function finish(t: Base): ShopeeTotals {
  const { feeGmv, feeAmt, profitRows, ...rest } = t
  const known = profitRows > 0
  return {
    ...rest,
    profitKnown: known,
    roas: t.spend > 0 ? t.gmv / t.spend : null,
    adRoas: t.spend > 0 ? t.adGmv / t.spend : null,
    cpr: t.orders > 0 && t.spend > 0 ? t.spend / t.orders : null,
    ctr: t.impressions > 0 ? (t.clicks / t.impressions) * 100 : null,
    poas: known && t.spend > 0 ? t.profit / t.spend : null,
    npm: known && t.gmv > 0 ? (t.profit / t.gmv) * 100 : null,
    marginPerOrder: known && t.orders > 0 ? t.profit / t.orders : null,
    _profitRows: profitRows,
    feePct: feeGmv > 0 ? (feeAmt / feeGmv) * 100 : null,
    _feeGmv: feeGmv,
    _feeAmt: feeAmt,
  }
}

const zero = (): Base => ({
  orders: 0, units: 0, gmv: 0, spend: 0, adGmv: 0, adOrders: 0, impressions: 0, clicks: 0,
  netRevenue: 0, hpp: 0, hppMissingUnits: 0, profit: 0, feeGmv: 0, feeAmt: 0, profitGap: false, profitRows: 0,
})

export function sumShopee(rows: ShopeeRow[]): ShopeeTotals {
  const t = zero()
  for (const r of rows) {
    t.orders += r.orders
    t.units += r.units
    t.gmv += r.gmv
    t.spend += r.spend
    t.adGmv += r.ad_gmv
    t.adOrders += r.ad_orders
    t.impressions += r.impressions
    t.clicks += r.clicks
    if (r.profit === null) {
      if (r.gmv > 0 || r.spend > 0) t.profitGap = true
      continue
    }
    t.profitRows += 1
    t.profit += r.profit
    t.netRevenue += r.net_revenue ?? 0
    t.hpp += r.hpp_total
    t.hppMissingUnits += r.hpp_missing_units
    if (r.gmv > 0 && r.net_revenue !== null) {
      t.feeGmv += r.gmv
      t.feeAmt += r.gmv - r.net_revenue
    }
  }
  return finish(t)
}

/** gabungkan beberapa total (mis. summary tabel produk) — rasio dihitung ulang dari jumlah */
export function mergeTotals(list: ShopeeTotals[]): ShopeeTotals {
  const t = zero()
  for (const x of list) {
    t.orders += x.orders
    t.units += x.units
    t.gmv += x.gmv
    t.spend += x.spend
    t.adGmv += x.adGmv
    t.adOrders += x.adOrders
    t.impressions += x.impressions
    t.clicks += x.clicks
    t.netRevenue += x.netRevenue
    t.hpp += x.hpp
    t.hppMissingUnits += x.hppMissingUnits
    t.profit += x.profit
    t.feeGmv += x._feeGmv
    t.feeAmt += x._feeAmt
    t.profitGap ||= x.profitGap
    t.profitRows += x._profitRows
  }
  return finish(t)
}

/** NPM < 10% atau rugi — sama dengan aturan badge merah halaman TikTok */
export function isWarning(t: ShopeeTotals): boolean {
  return t.profitKnown && (t.gmv > 0 || t.spend > 0) && (t.profit < 0 || (t.npm !== null && t.npm < NPM_THRESHOLD))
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
