// Agregasi metrik iklan. Rasio SELALU dihitung ulang dari total (bukan rata-rata kolom rasio),
// supaya angka periode multi-hari & summary brand konsisten.

export const BRANDS = ['Ghazal', 'Sultan Kasturi', 'Freca', 'Momea'] as const
export type Brand = (typeof BRANDS)[number]

export function brandSlug(b: string): string {
  return b.toLowerCase().replace(/\s+/g, '-')
}
export function brandFromSlug(slug: string): Brand | null {
  return BRANDS.find((b) => brandSlug(b) === slug) ?? null
}

export type Platform = 'tiktok' | 'shopee'
export const PLATFORM_NAME: Record<Platform, string> = { tiktok: 'TikTok', shopee: 'Shopee' }

export type AdsRow = {
  /** asal data: ads_daily (TikTok) / shopee_daily (Shopee) */
  platform: Platform
  /** nama toko Shopee (khusus platform shopee) */
  shop_name?: string | null
  date: string
  brand: string
  product: string
  orders: number | null
  gmv: number | null
  spend: number | null
  cpr: number | null
  roas: number | null
  profit: number | null
  poas: number | null
  npm: number | null
  margin_per_order: number | null
  fee_pct: number | null
  cancel_pct: number | null
  rts_pct: number | null
  updated_at: string | null
}

export type Totals = {
  orders: number
  gmv: number
  spend: number
  /** null = belum dihitung (semua baris aktif berasal dari Shopee yang profitnya belum dihitung) */
  profit: number | null
  /** ada baris Shopee yang profitnya belum dihitung → profit/NPM/POAS hanya dari sisanya (TikTok) */
  profitExcludesShopee?: boolean
  /** GMV / Spend */
  roas: number | null
  /** Profit / Spend */
  poas: number | null
  /** Profit / GMV × 100 */
  npm: number | null
  /** Spend / Order */
  cpr: number | null
}

const n = (v: number | null | undefined) => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

/** Baris Shopee tanpa profit = profit belum dihitung (bukan 0). Baris TikTok tetap seperti semula. */
const profitUnknown = (r: AdsRow) => r.platform === 'shopee' && (r.profit === null || r.profit === undefined)

export function sumRows(rows: AdsRow[]): Totals {
  let orders = 0
  let gmv = 0
  let spend = 0
  let profit = 0
  // GMV & spend dari baris yang profitnya diketahui → penyebut NPM & POAS
  let gmvP = 0
  let spendP = 0
  let known = 0
  let unknown = 0
  for (const r of rows) {
    orders += n(r.orders)
    gmv += n(r.gmv)
    spend += n(r.spend)
    if (profitUnknown(r)) {
      if (n(r.gmv) + n(r.spend) + n(r.orders) > 0) unknown += 1
      continue
    }
    known += 1
    profit += n(r.profit)
    gmvP += n(r.gmv)
    spendP += n(r.spend)
  }
  const na = known === 0 && unknown > 0
  return {
    orders,
    gmv,
    spend,
    profit: na ? null : profit,
    profitExcludesShopee: unknown > 0,
    roas: spend > 0 ? gmv / spend : null,
    poas: !na && spendP > 0 ? profit / spendP : null,
    npm: !na && gmvP > 0 ? (profit / gmvP) * 100 : null,
    cpr: orders > 0 ? spend / orders : null,
  }
}

export const NPM_THRESHOLD = 10

/** Peringatan: NPM < 10% atau profit negatif */
export function isWarning(t: Totals): boolean {
  if (t.profit === null) return false
  if (t.profit < 0) return true
  if (t.npm !== null && t.npm < NPM_THRESHOLD) return true
  return false
}

export function warningReason(t: Totals): string | null {
  if (t.profit === null) return null
  if (t.profit < 0) return 'Rugi'
  if (t.npm !== null && t.npm < NPM_THRESHOLD) return 'NPM < 10%'
  return null
}

export type ProductTotals = Totals & {
  product: string
  brand: string
  /** platform produk (produk dengan nama sama di dua platform tetap dipisah) */
  platform?: Platform
  shop_name?: string | null
}

/** kunci unik produk lintas platform */
export const productKey = (p: { platform?: Platform; brand: string; product: string }) => `${p.platform ?? 'tiktok'}|${p.brand}|${p.product}`

export function groupByProduct(rows: AdsRow[]): ProductTotals[] {
  const map = new Map<string, AdsRow[]>()
  for (const r of rows) {
    const k = productKey(r)
    const arr = map.get(k)
    if (arr) arr.push(r)
    else map.set(k, [r])
  }
  return [...map.values()].map((rs) => ({
    brand: rs[0].brand,
    product: rs[0].product,
    platform: rs[0].platform,
    shop_name: rs.find((r) => r.shop_name)?.shop_name ?? null,
    ...sumRows(rs),
  }))
}

export function filterPlatform(rows: AdsRow[], platform: Platform | 'all'): AdsRow[] {
  return platform === 'all' ? rows : rows.filter((r) => r.platform === platform)
}

export function filterBrand(rows: AdsRow[], brand: string | null): AdsRow[] {
  return brand ? rows.filter((r) => r.brand === brand) : rows
}
