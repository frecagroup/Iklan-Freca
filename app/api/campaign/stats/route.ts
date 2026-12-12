import type { NextRequest } from 'next/server'
import { BRANDS } from '@/lib/metrics'
import { campaignStats, fail, gmvAccount, reply, session } from '@/lib/tiktok/server'

/**
 * GET /api/campaign/stats?brand=Ghazal&from=2026-12-13&to=2026-12-13
 * Spend, GMV, pesanan PER CAMPAIGN dari laporan GMV Max TikTok (bukan gabungan produk).
 */
export const dynamic = 'force-dynamic'

const ISO = /^\d{4}-\d{2}-\d{2}$/

export async function GET(req: NextRequest) {
  const s = await session(false)
  if (s instanceof Response) return s
  const p = req.nextUrl.searchParams
  const brand = p.get('brand') ?? ''
  const from = p.get('from') ?? ''
  const to = p.get('to') ?? ''
  if (!(BRANDS as readonly string[]).includes(brand)) return fail(400, 'Brand tidak dikenal')
  if (!ISO.test(from) || !ISO.test(to) || from > to) return fail(400, 'Periode tidak valid')

  const acc = await gmvAccount(s.sb, brand)
  if (typeof acc === 'string') return fail(409, acc)
  if (!acc.store_id) return fail(409, 'ID toko akun GMV Max belum diketahui')

  const { stats, error } = await campaignStats(acc.advertiser_id, acc.store_id, from, to)
  if (error && Object.keys(stats).length === 0) return fail(502, error)
  return reply(200, { ok: true, stats, warning: error })
}
