import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { getServerSupabase } from '@/lib/supabase/server'
import type { CampaignConfig, IdentityRef } from './campaign'

/**
 * Panggilan TikTok Marketing API dari server (Vercel). Token TIKTOK_ACCESS_TOKEN hanya dibaca di sini:
 * tidak pernah dikirim ke klien, tidak di-log, bukan NEXT_PUBLIC_*.
 */

const API = 'https://business-api.tiktok.com/open_api/v1.3'
const TIMEOUT_MS = 25_000

export type TTResult<T = Record<string, unknown>> = { code: number | null; message: string; data: T | null; request_id: string | null }

function token(): string | null {
  return process.env.TIKTOK_ACCESS_TOKEN || null
}

async function call<T>(method: 'GET' | 'POST', path: string, params: Record<string, unknown>): Promise<TTResult<T>> {
  const t = token()
  if (!t) return { code: null, message: 'TIKTOK_ACCESS_TOKEN belum diisi di server (Vercel env).', data: null, request_id: null }
  let url = API + path
  const init: RequestInit = { method, headers: { 'Access-Token': t }, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) }
  if (method === 'GET') {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue
      q.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
    }
    url += '?' + q.toString()
  } else {
    ;(init.headers as Record<string, string>)['Content-Type'] = 'application/json'
    init.body = JSON.stringify(params)
  }
  try {
    const res = await fetch(url, init)
    const json = (await res.json().catch(() => null)) as { code?: unknown; message?: unknown; data?: unknown; request_id?: unknown } | null
    if (!json) return { code: null, message: `TikTok merespons HTTP ${res.status} tanpa JSON`, data: null, request_id: null }
    const code = Number(json.code)
    return {
      code: Number.isFinite(code) ? code : null,
      message: String(json.message ?? (res.ok ? 'OK' : `HTTP ${res.status}`)),
      data: (json.data ?? null) as T | null,
      request_id: json.request_id ? String(json.request_id) : null,
    }
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    return { code: null, message: timeout ? 'TikTok tidak merespons (timeout)' : 'Gagal menghubungi TikTok', data: null, request_id: null }
  }
}

export const ttGet = <T = Record<string, unknown>>(path: string, params: Record<string, unknown>) => call<T>('GET', path, params)
export const ttPost = <T = Record<string, unknown>>(path: string, body: Record<string, unknown>) => call<T>('POST', path, body)

export const ttMsg = (r: TTResult<unknown>) => (r.code === 0 ? 'OK' : `${r.code ?? '-'} ${r.message}`.trim())

// ---------------------------------------------------------------- respons & sesi

export function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}
export const fail = (status: number, message: string) => reply(status, { ok: false, message })

/** Origin lain (bukan web ini) ditolak — lapisan tambahan di atas cookie SameSite */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.get('host')
  } catch {
    return false
  }
}

type Sb = Awaited<ReturnType<typeof getServerSupabase>>

/** Sesi wajib; editor=true → wajib ads.is_creative_editor(). Kembalikan supabase atau Response error. */
export async function session(editor: boolean): Promise<{ sb: Sb; email: string | null } | Response> {
  let sb: Sb
  try {
    sb = await getServerSupabase()
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : 'Konfigurasi server belum lengkap')
  }
  const {
    data: { user },
  } = await sb.auth.getUser()
  if (!user) return fail(401, 'Sesi login habis, silakan login ulang.')
  if (editor) {
    const r = await sb.schema('ads').rpc('is_creative_editor')
    if (r.error) return fail(500, r.error.message)
    if (r.data !== true) return fail(403, 'Tidak punya akses mengatur campaign')
  }
  return { sb, email: user.email ?? null }
}

export type Account = {
  advertiser_id: string
  brand: string
  advertiser_name: string | null
  store_id: string | null
  store_name: string | null
  store_authorized_bc_id: string | null
  is_gmv_max: boolean
}

/** Akun GMV Max eksklusif brand (satu per toko), dari ads.tt_accounts() yang diisi eksekutor server. */
export async function gmvAccount(sb: Sb, brand: string): Promise<Account | string> {
  const r = await sb.schema('ads').rpc('tt_accounts')
  if (r.error) return r.error.message
  const all = (r.data ?? []) as Account[]
  const acc = all.find((a) => a.brand === brand && a.is_gmv_max)
  if (!acc) {
    return all.length
      ? `Akun GMV Max untuk ${brand} belum dikenali. Tunggu sync server (±15 menit) atau cek otorisasi toko di Ads Manager.`
      : 'Data akun iklan belum ada — eksekutor server belum jalan (lihat Pengaturan server).'
  }
  if (!acc.store_id || !acc.store_authorized_bc_id) return `Toko ${brand} belum lengkap (store / Business Center belum terbaca).`
  return acc
}

// ---------------------------------------------------------------- campaign

export type CampaignRow = {
  campaign_id: string
  campaign_name: string
  operation_status: string
  secondary_status: string | null
  create_time: string | null
  budget: number | null
  roas_bid: number | null
  product_specific_type: string | null
  item_group_ids: string[]
  identity_count: number | null
  schedule_start_time: string | null
  schedule_end_time: string | null
  detail: boolean
}

export async function listCampaigns(advertiserId: string, maxPages = 3): Promise<{ rows: Record<string, unknown>[]; error: string | null }> {
  const rows: Record<string, unknown>[] = []
  for (let page = 1; page <= maxPages; page++) {
    const r = await ttGet<{ list?: Record<string, unknown>[]; page_info?: { total_page?: number } }>('/gmv_max/campaign/get/', {
      advertiser_id: advertiserId,
      filtering: { gmv_max_promotion_types: ['PRODUCT_GMV_MAX'] },
      page,
      page_size: 100,
    })
    if (r.code !== 0) return { rows, error: `Daftar campaign: ${ttMsg(r)}` }
    rows.push(...(r.data?.list ?? []))
    if (page >= (r.data?.page_info?.total_page ?? 1)) break
  }
  return { rows, error: null }
}

export type CampaignStat = { spend: number; gmv: number; orders: number }

/**
 * Metrik per campaign dari laporan GMV Max (atribusi TikTok, tanggal = zona akun = WIB).
 * Spend = cost mentah TikTok (belum termasuk pajak).
 */
export async function campaignStats(advertiserId: string, storeId: string, from: string, to: string): Promise<{ stats: Record<string, CampaignStat>; error: string | null }> {
  const stats: Record<string, CampaignStat> = {}
  for (let page = 1; page <= 10; page++) {
    const r = await ttGet<{ list?: Array<{ dimensions?: Record<string, string>; metrics?: Record<string, string> }>; page_info?: { total_page?: number } }>(
      '/gmv_max/report/get/',
      {
        advertiser_id: advertiserId,
        store_ids: [storeId],
        start_date: from,
        end_date: to,
        dimensions: ['campaign_id', 'stat_time_day'],
        metrics: ['cost', 'gross_revenue', 'orders'],
        page,
        page_size: 1000,
      },
    )
    if (r.code !== 0) return { stats, error: `Laporan campaign: ${ttMsg(r)}` }
    for (const x of r.data?.list ?? []) {
      const id = String(x.dimensions?.campaign_id ?? '')
      if (!id) continue
      const m = x.metrics ?? {}
      const s = (stats[id] ??= { spend: 0, gmv: 0, orders: 0 })
      s.spend += Number(m.cost) || 0
      s.gmv += Number(m.gross_revenue) || 0
      s.orders += Number(m.orders) || 0
    }
    if (page >= (r.data?.page_info?.total_page ?? 1)) break
  }
  return { stats, error: null }
}

export async function campaignInfo(advertiserId: string, campaignId: string) {
  return ttGet<Record<string, unknown>>('/campaign/gmv_max/info/', { advertiser_id: advertiserId, campaign_id: campaignId })
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

export function toRow(base: Record<string, unknown>, info: Record<string, unknown> | null): CampaignRow {
  const src = info ?? base
  return {
    campaign_id: String(base.campaign_id),
    campaign_name: String(base.campaign_name ?? src.campaign_name ?? base.campaign_id),
    operation_status: String(src.operation_status ?? base.operation_status ?? ''),
    secondary_status: (base.secondary_status as string) ?? null,
    create_time: (base.create_time as string) ?? null,
    budget: num(info?.budget),
    roas_bid: num(info?.roas_bid),
    product_specific_type: (info?.product_specific_type as string) ?? null,
    item_group_ids: Array.isArray(info?.item_group_ids) ? (info!.item_group_ids as unknown[]).map(String) : [],
    identity_count: Array.isArray(info?.identity_list) ? (info!.identity_list as unknown[]).length : null,
    schedule_start_time: (info?.schedule_start_time as string) ?? null,
    schedule_end_time: (info?.schedule_end_time as string) ?? null,
    detail: info !== null,
  }
}

/** Ubah status campaign. Coba /campaign/status/update/, cadangan /campaign/gmv_max/update/. */
export async function setStatus(advertiserId: string, campaignId: string, status: 'ENABLE' | 'DISABLE') {
  const a = await ttPost('/campaign/status/update/', { advertiser_id: advertiserId, campaign_ids: [campaignId], operation_status: status })
  if (a.code === 0) return a
  const b = await ttPost('/campaign/gmv_max/update/', { advertiser_id: advertiserId, campaign_id: campaignId, operation_status: status })
  if (b.code === 0) return b
  return { ...b, message: `status/update: ${ttMsg(a)} | gmv_max/update: ${ttMsg(b)}` }
}

/** request_id idempoten (integer 64-bit sebagai string) */
export async function requestId(...parts: string[]): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('|')))
  const hex = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return BigInt('0x' + hex.slice(0, 15)).toString()
}

/** Isi permintaan create — SAMA dengan build_create_body di eksekutor server (ops/server/campaign_rules.py). */
export function buildCreateBody(acc: Account, cfg: CampaignConfig, name: string, reqId: string, schedule?: { start?: string | null; end?: string | null }) {
  const body: Record<string, unknown> = {
    request_id: reqId,
    advertiser_id: acc.advertiser_id,
    store_id: acc.store_id,
    store_authorized_bc_id: acc.store_authorized_bc_id,
    shopping_ads_type: 'PRODUCT',
    product_specific_type: cfg.product_specific_type,
    optimization_goal: 'VALUE',
    deep_bid_type: 'VO_MIN_ROAS',
    roas_bid: Number(cfg.roas_bid),
    budget: Number(cfg.budget),
    product_video_specific_type: 'AUTO_SELECTION',
    affiliate_posts_enabled: cfg.affiliate_posts_enabled !== false,
    accelerate_testing_for_new_videos: cfg.accelerate_testing_for_new_videos ? 'ON' : 'OFF',
    campaign_name: name.slice(0, 512),
  }
  if (schedule?.start) {
    body.schedule_type = 'SCHEDULE_START_END'
    body.schedule_start_time = schedule.start
    if (schedule.end) body.schedule_end_time = schedule.end
  } else {
    body.schedule_type = 'SCHEDULE_FROM_NOW'
    body.schedule_start_time = new Date().toISOString().slice(0, 19).replace('T', ' ')
  }
  if (cfg.product_specific_type === 'CUSTOMIZED_PRODUCTS') body.item_group_ids = cfg.item_group_ids.map(String)
  const ids = (cfg.identity_list ?? []).map((i) => identityItem(acc, i))
  if (ids.length) body.identity_list = ids
  return body
}

/**
 * Satu akun TikTok untuk identity_list — persis seperti /gmv_max/identity/get/.
 * ID toko hanya untuk akun yang dititipkan lewat toko; jangan ditebak (akun BC milik BC toko sendiri
 * ditolak "lack of ad delivery permissions" kalau diberi ID toko).
 */
export function identityItem(acc: Account, i: IdentityRef): Record<string, string> {
  const o: Record<string, string> = { identity_id: String(i.identity_id), identity_type: i.identity_type }
  if (i.identity_authorized_bc_id) o.identity_authorized_bc_id = String(i.identity_authorized_bc_id)
  if (i.identity_authorized_shop_id) o.identity_authorized_shop_id = String(i.identity_authorized_shop_id)
  if (i.identity_type === 'TTS_TT' && acc.store_id) o.store_id = acc.store_id
  return o
}

/** TikTok menolak karena salah satu akun TikTok (izin/akun tidak tersedia/data akun kurang) */
export const isIdentityError = (r: TTResult<unknown>) =>
  r.code === 40002 && /tiktok account|identity/i.test(r.message)

/**
 * Tambahkan akun TikTok ke campaign yang sudah dibuat, dan lewati akun yang ditolak TikTok.
 * TikTok menolak SELURUH daftar kalau satu akun bermasalah dan tidak menyebut akun mana, jadi daftar
 * dibelah dua terus sampai akun yang ditolak ketemu (sedikit panggilan kalau yang ditolak hanya sedikit).
 */
export async function addIdentities(acc: Account, campaignId: string, list: IdentityRef[]) {
  const used: IdentityRef[] = []
  const skipped: { identity: IdentityRef; reason: string }[] = []
  let fatal: string | null = null
  let calls = 0
  const attempt = async (group: IdentityRef[]): Promise<void> => {
    if (!group.length) return
    if (fatal || calls >= 40) {
      group.forEach((identity) => skipped.push({ identity, reason: fatal ?? 'batas percobaan tercapai' }))
      return
    }
    calls++
    const r = await ttPost('/campaign/gmv_max/update/', {
      advertiser_id: acc.advertiser_id,
      campaign_id: campaignId,
      identity_list: [...used, ...group].map((i) => identityItem(acc, i)),
    })
    if (r.code === 0) {
      used.push(...group)
      return
    }
    if (!isIdentityError(r)) {
      fatal = ttMsg(r)
      group.forEach((identity) => skipped.push({ identity, reason: fatal! }))
      return
    }
    if (group.length === 1) {
      skipped.push({ identity: group[0], reason: ttMsg(r) })
      return
    }
    const mid = Math.ceil(group.length / 2)
    await attempt(group.slice(0, mid))
    await attempt(group.slice(mid))
  }
  const mid = Math.ceil(list.length / 2)
  await attempt(list.slice(0, mid))
  await attempt(list.slice(mid))
  return { used, skipped, fatal, calls }
}
