import type { NextRequest } from 'next/server'
import { BRANDS } from '@/lib/metrics'
import { campaignInfo, fail, gmvAccount, listCampaigns, reply, session, ttGet, ttMsg } from '@/lib/tiktok/server'
import type { Identity, Product } from '@/lib/tiktok/campaign'

/**
 * GET /api/campaign/options?brand=Ghazal&items=id1,id2 — bahan form "Buat campaign" (seperti Seller Center):
 * akun TikTok, boleh "semua produk" atau tidak, rekomendasi ROI & budget TikTok, katalog produk + produk yang sedang dipakai.
 */
export const dynamic = 'force-dynamic'

const ID_RE = /^\d{1,32}$/

export async function GET(req: NextRequest) {
  const s = await session(false)
  if (s instanceof Response) return s
  const brand = req.nextUrl.searchParams.get('brand') ?? ''
  if (!(BRANDS as readonly string[]).includes(brand)) return fail(400, 'Brand tidak dikenal')
  const items = (req.nextUrl.searchParams.get('items') ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => ID_RE.test(x))
    .slice(0, 50)

  const acc = await gmvAccount(s.sb, brand)
  if (typeof acc === 'string') return fail(409, acc)
  const warnings: string[] = []

  const [idRes, usage, rec, prodRes, camps] = await Promise.all([
    ttGet<{ identity_list?: Record<string, unknown>[] }>('/gmv_max/identity/get/', {
      advertiser_id: acc.advertiser_id,
      store_id: acc.store_id,
      store_authorized_bc_id: acc.store_authorized_bc_id,
    }),
    ttGet<{ promote_all_products_allowed?: boolean }>('/gmv_max/store/shop_ad_usage_check/', { advertiser_id: acc.advertiser_id, store_id: acc.store_id }),
    ttGet<{ roas_bid?: number; budget?: number }>('/gmv_max/bid/recommend/', {
      advertiser_id: acc.advertiser_id,
      store_id: acc.store_id,
      shopping_ads_type: 'PRODUCT',
      optimization_goal: 'VALUE',
      ...(items.length ? { item_group_ids: items } : {}),
    }),
    s.sb.schema('ads').rpc('tt_product_list', { p_brand: brand }),
    listCampaigns(acc.advertiser_id, 2),
  ])

  if (idRes.code !== 0) warnings.push(`Akun TikTok: ${ttMsg(idRes)}`)
  if (usage.code !== 0) warnings.push(`Cek semua produk: ${ttMsg(usage)}`)
  if (rec.code !== 0) warnings.push(`Rekomendasi ROI/budget: ${ttMsg(rec)}`)
  if (prodRes.error) warnings.push(`Katalog produk: ${prodRes.error.message}`)
  if (camps.error) warnings.push(camps.error)

  const identities: Identity[] = (idRes.data?.identity_list ?? []).map((i) => ({
    identity_id: String(i.identity_id),
    identity_type: i.identity_type as Identity['identity_type'],
    identity_authorized_bc_id: (i.identity_authorized_bc_id as string) ?? null,
    identity_authorized_shop_id: i.identity_authorized_shop_id ? String(i.identity_authorized_shop_id) : null,
    display_name: (i.display_name as string) ?? null,
    user_name: (i.user_name as string) ?? null,
    product_gmv_max_available: i.product_gmv_max_available === true,
    unavailable_reason: (i.unavailable_reason as string) ?? null,
  }))

  // produk yang sedang dipakai campaign aktif (satu produk hanya boleh di satu campaign aktif)
  const occupied: Record<string, string> = {}
  const active = camps.rows.filter((c) => c.operation_status === 'ENABLE').slice(0, 15)
  const infos = await Promise.all(active.map((c) => campaignInfo(acc.advertiser_id, String(c.campaign_id))))
  infos.forEach((r, i) => {
    if (r.code !== 0 || !r.data) return
    for (const id of (r.data.item_group_ids as unknown[] | undefined) ?? []) occupied[String(id)] = String(active[i].campaign_name ?? active[i].campaign_id)
  })

  const products = ((prodRes.data ?? []) as Product[]).filter((p) => p.status !== 'TIDAK AKTIF')
  if (!products.length) warnings.push('Katalog produk belum ada — tunggu sync server (±15 menit).')

  return reply(200, {
    ok: true,
    account: { advertiser_id: acc.advertiser_id, advertiser_name: acc.advertiser_name, store_id: acc.store_id, store_name: acc.store_name },
    identities,
    promote_all_allowed: usage.code === 0 ? usage.data?.promote_all_products_allowed === true : null,
    recommend: rec.code === 0 ? { roas_bid: rec.data?.roas_bid ?? null, budget: rec.data?.budget ?? null } : null,
    products,
    occupied,
    warnings,
  })
}
