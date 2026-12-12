import type { NextRequest } from 'next/server'
import { BRANDS } from '@/lib/metrics'
import { campaignInfo, fail, gmvAccount, listCampaigns, reply, session, toRow, type CampaignRow } from '@/lib/tiktok/server'

/**
 * GET /api/campaign/list?brand=Ghazal — campaign Product GMV Max milik akun GMV Max brand itu (langsung dari TikTok).
 * Semua user login boleh melihat. Detail (budget, ROI, produk) diambil untuk campaign aktif + 15 terbaru.
 */
export const dynamic = 'force-dynamic'

const DETAIL_MAX = 15

export async function GET(req: NextRequest) {
  const s = await session(false)
  if (s instanceof Response) return s
  const brand = req.nextUrl.searchParams.get('brand') ?? ''
  if (!(BRANDS as readonly string[]).includes(brand)) return fail(400, 'Brand tidak dikenal')

  const acc = await gmvAccount(s.sb, brand)
  if (typeof acc === 'string') return fail(409, acc)

  const { rows, error } = await listCampaigns(acc.advertiser_id)
  if (error && rows.length === 0) return fail(502, error)

  rows.sort((a, b) => String(b.create_time ?? '').localeCompare(String(a.create_time ?? '')))
  const active = rows.filter((r) => r.operation_status === 'ENABLE')
  const want = [...active, ...rows.filter((r) => r.operation_status !== 'ENABLE').slice(0, Math.max(0, DETAIL_MAX - active.length))]
  const wantIds = new Set(want.map((r) => String(r.campaign_id)))
  const infos = new Map<string, Record<string, unknown>>()
  // paralel, maksimal 5 sekaligus (batas rate TikTok)
  const queue = [...wantIds]
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        const r = await campaignInfo(acc.advertiser_id, id)
        if (r.code === 0 && r.data) infos.set(id, r.data)
      }
    }),
  )
  const campaigns: CampaignRow[] = rows.map((r) => toRow(r, infos.get(String(r.campaign_id)) ?? null))
  return reply(200, {
    ok: true,
    account: { advertiser_id: acc.advertiser_id, advertiser_name: acc.advertiser_name, store_id: acc.store_id, store_name: acc.store_name },
    campaigns,
    warning: error,
  })
}
