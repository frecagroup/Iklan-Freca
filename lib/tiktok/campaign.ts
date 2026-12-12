// Campaign TikTok GMV Max — tipe, helper murni, dan pemanggil API/RPC untuk halaman Campaign & Saldo.
// Aman dipakai di klien (tidak ada token di sini).
import { getSupabase } from '@/lib/supabase/client'

export type IdentityType = 'TT_USER' | 'BC_AUTH_TT' | 'TTS_TT'
export type IdentityRef = {
  identity_id: string
  identity_type: IdentityType
  identity_authorized_bc_id?: string | null
  identity_authorized_shop_id?: string | null
  display_name?: string | null
}

/** Isi form "Buat campaign" (juga config aturan kind=create). */
export type CampaignConfig = {
  campaign_name: string
  product_specific_type: 'ALL' | 'CUSTOMIZED_PRODUCTS'
  item_group_ids: string[]
  roas_bid: number
  budget: number
  identity_list: IdentityRef[]
  affiliate_posts_enabled: boolean
  accelerate_testing_for_new_videos: boolean
}

export type DisableConfig = { match: 'old_date' | 'all' | 'contains'; contains?: string }

export type Rule = {
  id: string
  brand: string
  kind: 'create' | 'disable'
  name: string
  enabled: boolean
  dry_run: boolean
  run_time: string // HH:MM:SS
  days: number[] | null
  config: Partial<CampaignConfig> & Partial<DisableConfig>
  last_run_date: string | null
  last_run_at: string | null
  last_ok: boolean | null
  last_message: string | null
  created_by: string | null
  updated_by: string | null
  updated_at: string
}

export type LogRow = {
  id: number
  at: string
  source: 'web' | 'aturan'
  rule_id: string | null
  user_email: string | null
  brand: string | null
  advertiser_id: string | null
  campaign_id: string | null
  campaign_name: string | null
  action: string
  dry_run: boolean
  ok: boolean
  tiktok_code: string | null
  message: string | null
}

export type Campaign = {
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

export type Identity = {
  identity_id: string
  identity_type: IdentityType
  identity_authorized_bc_id: string | null
  identity_authorized_shop_id: string | null
  display_name: string | null
  user_name: string | null
  product_gmv_max_available: boolean
  unavailable_reason: string | null
  /** nama campaign tim yang memakai akun ini (akun yang terbukti bisa dipakai) */
  used_by: string | null
}

/** akun bisa dipilih: TikTok bilang tersedia dan tidak ada alasan penolakan (OCCUPIED/UNAUTHORIZED/…) */
export const identityUsable = (i: Identity) => i.product_gmv_max_available && !i.unavailable_reason

export const MAX_IDENTITIES = 50 // sama dengan Seller Center ("x / 50 dipilih")

/** urutan tampil & prioritas "pilih semua": dipakai tim → tanpa catatan TikTok → sisanya */
export const sortIdentities = (list: Identity[]) =>
  [...list].sort((a, b) => Number(!!b.used_by) - Number(!!a.used_by) || Number(identityUsable(b)) - Number(identityUsable(a)))

export const identityRef = (i: Identity): IdentityRef => ({
  identity_id: i.identity_id,
  identity_type: i.identity_type,
  identity_authorized_bc_id: i.identity_authorized_bc_id,
  identity_authorized_shop_id: i.identity_authorized_shop_id,
  display_name: i.display_name ?? i.user_name,
})

export type Product = {
  item_group_id: string
  title: string | null
  status: string | null
  image_url: string | null
  price: string | null
  /** nama produk di dashboard (grup di public.ads_daily) */
  product_group: string | null
}

export type Options = {
  account: { advertiser_id: string; advertiser_name: string | null; store_id: string; store_name: string | null }
  identities: Identity[]
  promote_all_allowed: boolean | null
  recommend: { roas_bid: number | null; budget: number | null } | null
  products: Product[]
  /** item_group_id → nama campaign aktif yang sedang memakai produk itu */
  occupied: Record<string, string>
  warnings: string[]
}

export const DAY_LABELS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] as const

// ---------------------------------------------------------------- helper murni

const pad = (n: number) => String(n).padStart(2, '0')

/** Tanggal WIB hari ini sebagai {y,m,d} */
export function wibParts(d: Date = new Date()) {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  const [y, m, dd] = s.split('-').map(Number)
  return { y, m, d: dd }
}

/** {ddmm} {dd} {mm} {yy} {yyyy} → tanggal (WIB) — sama dengan render_name di eksekutor server */
export function renderName(tpl: string, d: Date = new Date()): string {
  const p = wibParts(d)
  return tpl
    .replaceAll('{ddmm}', pad(p.d) + pad(p.m))
    .replaceAll('{dd}', pad(p.d))
    .replaceAll('{mm}', pad(p.m))
    .replaceAll('{yyyy}', String(p.y))
    .replaceAll('{yy}', String(p.y).slice(2))
    .trim()
}

/** Tanggal di nama campaign (DDMM / DD-MM / DD/MM) — sama dengan name_date di eksekutor server */
export function nameDate(name: string, today: { y: number; m: number; d: number } = wibParts()): Date | null {
  const re = /(?<!\d)(\d{2})[/\-.]?(\d{2})(?!\d)/g
  const t = Date.UTC(today.y, today.m - 1, today.d)
  for (const m of name.matchAll(re)) {
    const dd = Number(m[1])
    const mm = Number(m[2])
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12) continue
    let c = Date.UTC(today.y, mm - 1, dd)
    if (new Date(c).getUTCDate() !== dd) continue
    if (c > t + 60 * 86400_000) c = Date.UTC(today.y - 1, mm - 1, dd)
    return new Date(c)
  }
  return null
}

export function isOldDated(name: string, today = wibParts()): boolean {
  const d = nameDate(name, today)
  return d !== null && d.getTime() < Date.UTC(today.y, today.m - 1, today.d)
}

/** Validasi form create; null = valid */
export function validateConfig(c: CampaignConfig): string | null {
  if (!c.campaign_name.trim()) return 'Nama campaign wajib diisi'
  if (c.product_specific_type === 'CUSTOMIZED_PRODUCTS' && c.item_group_ids.length === 0) return 'Pilih minimal 1 produk'
  if (c.item_group_ids.length > 400) return 'Maksimal 400 produk per campaign'
  if (!(c.roas_bid > 0)) return 'Target ROI wajib lebih dari 0'
  if (!(c.budget > 0)) return 'Budget harian wajib diisi'
  if (c.identity_list.length > MAX_IDENTITIES) return `Maksimal ${MAX_IDENTITIES} akun TikTok per campaign`
  return null
}

export function emptyConfig(): CampaignConfig {
  return {
    campaign_name: '',
    product_specific_type: 'CUSTOMIZED_PRODUCTS',
    item_group_ids: [],
    roas_bid: 0,
    budget: 0,
    identity_list: [],
    affiliate_posts_enabled: true,
    accelerate_testing_for_new_videos: false,
  }
}

/** "2026-12-11 17:05:00" (UTC dari TikTok) → Date */
export function utcStr(s: string | null): Date | null {
  if (!s) return null
  const d = new Date(s.replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime()) ? null : d
}

/** datetime-local (WIB) → "YYYY-MM-DD HH:MM:SS" UTC untuk TikTok */
export function wibLocalToUtc(v: string): string | null {
  if (!v) return null
  const d = new Date(v + ':00+07:00')
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 19).replace('T', ' ')
}

// ---------------------------------------------------------------- API route (server memegang token TikTok)

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init })
  } catch {
    throw new Error('Tidak bisa menghubungi server. Cek koneksi lalu coba lagi.')
  }
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) {
    throw new Error(res.redirected ? 'Sesi login habis, silakan login ulang.' : `Server error (${res.status})`)
  }
  const json = (await res.json()) as T & { ok?: boolean; message?: string }
  if (!res.ok || json.ok === false) throw new Error(json.message || `Gagal (${res.status})`)
  return json
}

export async function fetchCampaigns(brand: string) {
  return api<{ ok: true; account: Options['account']; campaigns: Campaign[]; warning: string | null }>(
    `/api/campaign/list?brand=${encodeURIComponent(brand)}`,
  )
}

export type CampaignStat = { spend: number; gmv: number; orders: number }

/** Spend/GMV/pesanan per campaign dari laporan TikTok (spend mentah, belum pajak) */
export async function fetchCampaignStats(brand: string, from: string, to: string) {
  const q = new URLSearchParams({ brand, from, to })
  return api<{ ok: true; stats: Record<string, CampaignStat>; warning: string | null }>(`/api/campaign/stats?${q.toString()}`)
}

export async function fetchOptions(brand: string, items: string[] = []) {
  const q = new URLSearchParams({ brand })
  if (items.length) q.set('items', items.slice(0, 50).join(','))
  return api<{ ok: true } & Options>(`/api/campaign/options?${q.toString()}`)
}

export type ActionBody =
  | { action: 'create'; brand: string; config: CampaignConfig; schedule_start?: string | null; schedule_end?: string | null }
  | { action: 'enable' | 'disable'; brand: string; campaign_id: string; campaign_name?: string }
  | { action: 'update'; brand: string; campaign_id: string; campaign_name?: string; budget?: number | null; roas_bid?: number | null }

export async function campaignAction(body: ActionBody) {
  return api<{ ok: true; message: string; campaign_id?: string }>('/api/campaign/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// ---------------------------------------------------------------- RPC database

const ads = () => getSupabase().schema('ads')

/** Katalog produk TikTok brand (dari server, ±15 menit). Kosong bila belum ada / gagal (tidak melempar). */
export async function fetchCatalog(brand: string): Promise<Product[]> {
  const { data, error } = await ads().rpc('tt_product_list', { p_brand: brand })
  if (error) return []
  return (data ?? []) as Product[]
}

/** nama produk dashboard → gambar (produk pertama yang punya gambar) */
export function imagesByProduct(catalog: Product[]): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const p of catalog) {
    if (!p.product_group) continue
    if (!out[p.product_group] && p.image_url) out[p.product_group] = p.image_url
  }
  return out
}

/** item_group_id → nama produk dashboard */
export function groupOf(catalog: Product[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of catalog) if (p.product_group) out[p.item_group_id] = p.product_group
  return out
}

export async function fetchRules(): Promise<Rule[]> {
  const { data, error } = await ads().rpc('tt_rule_list')
  if (error) throw error
  return (data ?? []) as Rule[]
}

export async function saveRule(r: {
  id: string | null
  brand: string
  kind: Rule['kind']
  name: string
  enabled: boolean
  dry_run: boolean
  run_time: string // HH:MM
  days: number[] | null
  config: Rule['config']
}): Promise<string> {
  const { data, error } = await ads().rpc('tt_rule_save', {
    p_id: r.id,
    p_brand: r.brand,
    p_kind: r.kind,
    p_name: r.name,
    p_enabled: r.enabled,
    p_dry_run: r.dry_run,
    p_run_time: r.run_time,
    p_days: r.days && r.days.length < 7 ? r.days : null,
    p_config: r.config,
  })
  if (error) throw error
  return String(data)
}

export async function setRuleEnabled(id: string, enabled: boolean) {
  const { error } = await ads().rpc('tt_rule_set_enabled', { p_id: id, p_enabled: enabled })
  if (error) throw error
}

export async function deleteRule(id: string) {
  const { error } = await ads().rpc('tt_rule_delete', { p_id: id })
  if (error) throw error
}

export async function setAllRules(enabled: boolean): Promise<number> {
  const { data, error } = await ads().rpc('tt_rule_set_all', { p_enabled: enabled })
  if (error) throw error
  return Number(data ?? 0)
}

export async function fetchLog(brand: string | null, limit = 100): Promise<LogRow[]> {
  const { data, error } = await ads().rpc('tt_log_list', { p_limit: limit, p_brand: brand })
  if (error) throw error
  return (data ?? []) as LogRow[]
}

export async function fetchExecutor(): Promise<{ last_run_at: string | null; last_ok: boolean | null; note: string | null } | null> {
  const { data, error } = await ads().rpc('tt_executor_info')
  if (error) throw error
  const rows = (data ?? []) as Array<{ last_run_at: string | null; last_ok: boolean | null; note: string | null }>
  return rows[0] ?? null
}

export type SaldoRow = {
  advertiser_id: string
  brand: string
  advertiser_name: string | null
  is_gmv_max: boolean
  remaining_input: number | null
  input_at: string | null
  input_by: string | null
  spend_since: number | null
  remaining_est: number | null
  spend_24h: number | null
  spend_today: number | null
  computed_at: string | null
  note: string | null
}

export async function fetchSaldo(): Promise<SaldoRow[]> {
  const { data, error } = await ads().rpc('tt_saldo_list')
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => {
    const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
    return {
      ...(r as unknown as SaldoRow),
      remaining_input: n(r.remaining_input),
      spend_since: n(r.spend_since),
      remaining_est: n(r.remaining_est),
      spend_24h: n(r.spend_24h),
      spend_today: n(r.spend_today),
    }
  })
}

export async function setSaldo(advertiserId: string, remaining: number) {
  const { error } = await ads().rpc('tt_saldo_set', { p_advertiser_id: advertiserId, p_remaining: remaining })
  if (error) throw error
}
