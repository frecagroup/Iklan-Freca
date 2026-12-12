import type { NextRequest } from 'next/server'
import { BRANDS } from '@/lib/metrics'
import { validateConfig, type CampaignConfig, type IdentityRef } from '@/lib/tiktok/campaign'
import { buildCreateBody, fail, gmvAccount, reply, requestId, sameOrigin, session, setStatus, ttMsg, ttPost, type TTResult } from '@/lib/tiktok/server'

/**
 * POST /api/campaign/action — aksi campaign Product GMV Max (hanya editor: ads.is_creative_editor()).
 *   { action: 'create', brand, config, schedule_start?, schedule_end? }   (jadwal = "YYYY-MM-DD HH:MM:SS" UTC)
 *   { action: 'enable' | 'disable', brand, campaign_id }
 *   { action: 'update', brand, campaign_id, budget?, roas_bid? }
 * Semua hasil (berhasil/gagal) dicatat ke ads.tt_campaign_log lewat RPC ads.tt_log_web_action.
 */
export const dynamic = 'force-dynamic'

const ID_RE = /^\d{1,32}$/
const TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

function parseConfig(raw: unknown): CampaignConfig | string {
  if (!raw || typeof raw !== 'object') return 'config wajib diisi'
  const c = raw as Record<string, unknown>
  const ids = Array.isArray(c.item_group_ids) ? c.item_group_ids.map((x) => String(x).trim()) : []
  if (ids.some((x) => !ID_RE.test(x))) return 'ID produk tidak valid'
  const identities: IdentityRef[] = []
  for (const i of Array.isArray(c.identity_list) ? c.identity_list : []) {
    const o = (i ?? {}) as Record<string, unknown>
    const type = String(o.identity_type ?? '')
    if (!['TT_USER', 'BC_AUTH_TT', 'TTS_TT'].includes(type)) return 'Jenis akun TikTok tidak valid'
    if (!/^[\w-]{1,64}$/.test(String(o.identity_id ?? ''))) return 'ID akun TikTok tidak valid'
    identities.push({
      identity_id: String(o.identity_id),
      identity_type: type as IdentityRef['identity_type'],
      identity_authorized_bc_id: o.identity_authorized_bc_id ? String(o.identity_authorized_bc_id) : null,
    })
  }
  const cfg: CampaignConfig = {
    campaign_name: String(c.campaign_name ?? '').trim(),
    product_specific_type: c.product_specific_type === 'ALL' ? 'ALL' : 'CUSTOMIZED_PRODUCTS',
    item_group_ids: [...new Set(ids)],
    roas_bid: Number(c.roas_bid),
    budget: Number(c.budget),
    identity_list: identities,
    affiliate_posts_enabled: c.affiliate_posts_enabled !== false,
    accelerate_testing_for_new_videos: c.accelerate_testing_for_new_videos === true,
  }
  return validateConfig(cfg) ?? cfg
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, 'Origin tidak diizinkan')
  const s = await session(true)
  if (s instanceof Response) return s

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail(400, 'Body harus JSON')
  }
  const action = String(body.action ?? '')
  const brand = String(body.brand ?? '')
  if (!(BRANDS as readonly string[]).includes(brand)) return fail(400, 'Brand tidak dikenal')
  if (!['create', 'enable', 'disable', 'update'].includes(action)) return fail(400, 'Aksi tidak dikenal')

  const acc = await gmvAccount(s.sb, brand)
  if (typeof acc === 'string') return fail(409, acc)

  let tt: TTResult<Record<string, unknown>>
  let campaignId: string | null = null
  let campaignName: string | null = body.campaign_name ? String(body.campaign_name).slice(0, 512) : null
  let detail: Record<string, unknown> = {}
  let done = ''

  if (action === 'create') {
    const cfg = parseConfig(body.config)
    if (typeof cfg === 'string') return fail(400, cfg)
    const start = body.schedule_start ? String(body.schedule_start) : null
    const end = body.schedule_end ? String(body.schedule_end) : null
    if ((start && !TS_RE.test(start)) || (end && !TS_RE.test(end))) return fail(400, 'Format jadwal tidak valid')
    if (start && end && end <= start) return fail(400, 'Waktu selesai harus setelah waktu mulai')
    campaignName = cfg.campaign_name
    // request_id: klik ganda dalam 10 detik dengan isi sama tidak membuat campaign dobel
    const reqId = await requestId(s.email ?? '', JSON.stringify(cfg), start ?? '', String(Math.floor(Date.now() / 10_000)))
    const payload = buildCreateBody(acc, cfg, cfg.campaign_name, reqId, { start, end })
    detail = payload
    tt = await ttPost('/campaign/gmv_max/create/', payload)
    campaignId = tt.code === 0 && tt.data?.campaign_id ? String(tt.data.campaign_id) : null
    done = `Campaign "${cfg.campaign_name}" dibuat`
  } else {
    campaignId = String(body.campaign_id ?? '')
    if (!ID_RE.test(campaignId)) return fail(400, 'campaign_id tidak valid')
    if (action === 'update') {
      const upd: Record<string, unknown> = { advertiser_id: acc.advertiser_id, campaign_id: campaignId }
      if (body.budget !== undefined && body.budget !== null) {
        const b = Number(body.budget)
        if (!(b > 0)) return fail(400, 'Budget harus lebih dari 0')
        upd.budget = b
      }
      if (body.roas_bid !== undefined && body.roas_bid !== null) {
        const r = Number(body.roas_bid)
        if (!(r > 0)) return fail(400, 'Target ROI harus lebih dari 0')
        upd.roas_bid = r
      }
      if (upd.budget === undefined && upd.roas_bid === undefined) return fail(400, 'Tidak ada yang diubah')
      detail = upd
      tt = await ttPost('/campaign/gmv_max/update/', upd)
      done = 'Campaign diperbarui'
    } else {
      const status = action === 'enable' ? 'ENABLE' : 'DISABLE'
      detail = { advertiser_id: acc.advertiser_id, campaign_id: campaignId, operation_status: status }
      tt = await setStatus(acc.advertiser_id, campaignId, status)
      done = action === 'enable' ? 'Campaign dinyalakan' : 'Campaign dimatikan'
    }
  }

  const ok = tt.code === 0
  const log = await s.sb.schema('ads').rpc('tt_log_web_action', {
    p_brand: brand,
    p_advertiser_id: acc.advertiser_id,
    p_campaign_id: campaignId,
    p_campaign_name: campaignName,
    p_action: action,
    p_ok: ok,
    p_tiktok_code: tt.code === null ? null : String(tt.code),
    p_message: ok ? 'OK' : ttMsg(tt),
    p_detail: detail,
  })
  if (log.error) console.error('[campaign/action] log gagal:', log.error.message)

  if (!ok) {
    const msg = ttMsg(tt)
    const hint = /unavailable to choose due to permissions/i.test(msg)
      ? ' — Ada akun TikTok yang tidak punya izin untuk toko ini. Pakai akun berlabel "dipakai tim" saja, atau kosongkan pilihan akun.'
      : ''
    return fail(502, `TikTok menolak: ${msg}${hint}`)
  }
  return reply(200, { ok: true, message: `${done}.${log.error ? ` (catatan: log gagal disimpan — ${log.error.message})` : ''}`, campaign_id: campaignId })
}
