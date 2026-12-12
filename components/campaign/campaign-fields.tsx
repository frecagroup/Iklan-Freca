'use client'

// Isian "Buat campaign" Product GMV Max — urutan & pilihan disamakan dengan Seller Center:
// Nama → Produk (semua / tertentu) → Target ROI → Budget harian → (Jadwal) → Video & akun TikTok.
import { useMemo, useState } from 'react'
import { AlertTriangle, Check, Search, Sparkles } from 'lucide-react'
import { RupiahInput } from '@/components/form'
import { selectClass } from '@/components/ui'
import { cn } from '@/lib/cn'
import { decimal, rupiah } from '@/lib/format'
import { identityRef, identityUsable, MAX_IDENTITIES, sortIdentities, type CampaignConfig, type Identity, type Options } from '@/lib/tiktok/campaign'

export type Schedule = { mode: 'now' | 'custom'; start: string; end: string } // datetime-local WIB

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 rounded-xl border border-border p-4">
      <div>
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Radio({ on, onClick, title, desc, disabled }: { on: boolean; onClick: () => void; title: string; desc?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        on ? 'border-primary bg-primary/8' : 'border-border hover:bg-muted/60',
      )}
    >
      <span className={cn('mt-0.5 grid h-4 w-4 flex-shrink-0 place-items-center rounded-full border', on ? 'border-primary' : 'border-input')}>
        {on && <span className="h-2 w-2 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        {desc && <span className="block text-xs text-muted-foreground">{desc}</span>}
      </span>
    </button>
  )
}

export function Toggle({ on, onChange, label, desc }: { on: boolean; onChange: (v: boolean) => void; label: string; desc?: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="flex w-full items-start justify-between gap-3 text-left">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        {desc && <span className="block text-xs text-muted-foreground">{desc}</span>}
      </span>
      <span className={cn('relative mt-0.5 h-5 w-9 flex-shrink-0 rounded-full transition-colors', on ? 'bg-primary' : 'bg-input')}>
        <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', on ? 'left-[18px]' : 'left-0.5')} />
      </span>
    </button>
  )
}

function DecimalInput({ value, onChange, placeholder }: { value: number; onChange: (v: number) => void; placeholder?: string }) {
  const [text, setText] = useState(value > 0 ? String(value).replace('.', ',') : '')
  return (
    <input
      inputMode="decimal"
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.,]/g, '')
        setText(t)
        const n = Number(t.replace(',', '.'))
        onChange(Number.isFinite(n) ? n : 0)
      }}
      className={cn(selectClass(), 'tabular-nums')}
    />
  )
}

const identityKey = (i: { identity_id: string; identity_type: string }) => `${i.identity_type}:${i.identity_id}`


export function CampaignFields({
  value,
  onChange,
  options,
  loading,
  error,
  nameHint,
  schedule,
  onSchedule,
}: {
  value: CampaignConfig
  onChange: (v: CampaignConfig) => void
  options: Options | null
  loading: boolean
  error?: string | null
  /** keterangan di bawah nama (mis. token tanggal untuk aturan) */
  nameHint?: React.ReactNode
  /** null = tanpa pilihan jadwal (aturan selalu "mulai sekarang") */
  schedule?: Schedule | null
  onSchedule?: (s: Schedule) => void
}) {
  const set = (p: Partial<CampaignConfig>) => onChange({ ...value, ...p })
  const [q, setQ] = useState('')
  const [onlySelected, setOnlySelected] = useState(false)

  const products = useMemo(() => options?.products ?? [], [options])
  const selected = useMemo(() => new Set(value.item_group_ids), [value.item_group_ids])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return products.filter(
      (p) =>
        (!onlySelected || selected.has(p.item_group_id)) &&
        (!s || (p.title ?? '').toLowerCase().includes(s) || p.item_group_id.includes(s)),
    )
  }, [products, q, onlySelected, selected])
  // produk terpilih yang tidak ada di katalog (mis. dari aturan lama) tetap ditampilkan
  const unknownSelected = value.item_group_ids.filter((id) => !products.some((p) => p.item_group_id === id))

  const toggleProduct = (id: string) =>
    set({ item_group_ids: selected.has(id) ? value.item_group_ids.filter((x) => x !== id) : [...value.item_group_ids, id] })

  // urutan: dipakai tim → tersedia → berlabel TikTok (semua tetap bisa dicentang)
  const identities: Identity[] = sortIdentities(options?.identities ?? [])
  const pickedIds = new Set(value.identity_list.map(identityKey))
  const toggleIdentity = (i: Identity) => {
    const k = identityKey(i)
    if (!pickedIds.has(k) && value.identity_list.length >= MAX_IDENTITIES) return
    set({ identity_list: pickedIds.has(k) ? value.identity_list.filter((x) => identityKey(x) !== k) : [...value.identity_list, identityRef(i)] })
  }
  const maxPick = Math.min(identities.length, MAX_IDENTITIES)
  const allPicked = identities.length > 0 && value.identity_list.length >= maxPick

  const rec = options?.recommend
  const allAllowed = options?.promote_all_allowed

  return (
    <div className="space-y-3">
      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" /> {error}
        </p>
      )}
      {(options?.warnings ?? []).map((w) => (
        <p key={w} className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" /> {w}
        </p>
      ))}

      <Section title="Nama campaign">
        <input value={value.campaign_name} onChange={(e) => set({ campaign_name: e.target.value })} maxLength={200} className={selectClass()} placeholder="mis. ghazal raudhah 1212" />
        {nameHint}
      </Section>

      <Section title="Produk" hint="Satu produk hanya bisa ada di satu campaign GMV Max yang aktif.">
        <div className="grid gap-2 sm:grid-cols-2">
          <Radio
            on={value.product_specific_type === 'CUSTOMIZED_PRODUCTS'}
            onClick={() => set({ product_specific_type: 'CUSTOMIZED_PRODUCTS' })}
            title="Produk tertentu"
            desc="Pilih produk yang dipromosikan"
          />
          <Radio
            on={value.product_specific_type === 'ALL'}
            onClick={() => set({ product_specific_type: 'ALL', item_group_ids: [] })}
            disabled={allAllowed === false && value.product_specific_type !== 'ALL'}
            title="Semua produk"
            desc={allAllowed === false ? 'Tidak bisa: masih ada campaign produk tertentu yang aktif' : 'Mematikan iklan VSA/PSA lain di toko ini'}
          />
        </div>
        {value.product_specific_type === 'CUSTOMIZED_PRODUCTS' && (
          <div className="overflow-hidden rounded-lg border border-border">
            <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-2.5 py-2">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama / ID produk" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
              <button
                type="button"
                onClick={() => setOnlySelected((v) => !v)}
                className={cn('whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium', onlySelected ? 'bg-primary text-primary-foreground tactile' : 'text-muted-foreground hover:bg-muted')}
              >
                Terpilih {value.item_group_ids.length}
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto">
              {loading && !products.length ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">Memuat produk…</p>
              ) : (
                <>
                  {unknownSelected.map((id) => (
                    <ProductRow key={id} id={id} title="(tidak ada di katalog)" on onClick={() => toggleProduct(id)} />
                  ))}
                  {shown.map((p) => (
                    <ProductRow
                      key={p.item_group_id}
                      id={p.item_group_id}
                      title={p.title}
                      price={p.price}
                      image={p.image_url}
                      occupiedBy={options?.occupied[p.item_group_id]}
                      on={selected.has(p.item_group_id)}
                      onClick={() => toggleProduct(p.item_group_id)}
                    />
                  ))}
                  {!shown.length && !unknownSelected.length && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Tidak ada produk</p>}
                </>
              )}
            </div>
          </div>
        )}
      </Section>

      <div className="grid gap-3 sm:grid-cols-2">
        <Section title="Target ROI" hint="Iklan hanya membelanjakan budget bila target ini bisa tercapai.">
          <DecimalInput key={`roi-${value.roas_bid === 0 ? 'x' : 'v'}`} value={value.roas_bid} onChange={(v) => set({ roas_bid: v })} placeholder="mis. 5" />
          {rec?.roas_bid != null && (
            <button type="button" onClick={() => set({ roas_bid: Number(rec.roas_bid) })} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
              <Sparkles className="h-3.5 w-3.5" /> Rekomendasi TikTok: {decimal(rec.roas_bid, 2)}
            </button>
          )}
        </Section>
        <Section title="Budget harian">
          <RupiahInput value={value.budget || null} onChange={(v) => set({ budget: v ?? 0 })} />
          {rec?.budget != null && (
            <button type="button" onClick={() => set({ budget: Number(rec.budget) })} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
              <Sparkles className="h-3.5 w-3.5" /> Rekomendasi TikTok: {rupiah(rec.budget)}
            </button>
          )}
        </Section>
      </div>

      {schedule && onSchedule && (
        <Section title="Jadwal">
          <div className="grid gap-2 sm:grid-cols-2">
            <Radio on={schedule.mode === 'now'} onClick={() => onSchedule({ ...schedule, mode: 'now' })} title="Mulai sekarang" desc="Tanpa tanggal selesai" />
            <Radio on={schedule.mode === 'custom'} onClick={() => onSchedule({ ...schedule, mode: 'custom' })} title="Atur waktu" desc="Mulai & (opsional) selesai, WIB" />
          </div>
          {schedule.mode === 'custom' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-xs text-muted-foreground">
                Mulai (WIB)
                <input type="datetime-local" value={schedule.start} onChange={(e) => onSchedule({ ...schedule, start: e.target.value })} className={cn(selectClass(), 'mt-1')} />
              </label>
              <label className="block text-xs text-muted-foreground">
                Selesai (opsional)
                <input type="datetime-local" value={schedule.end} onChange={(e) => onSchedule({ ...schedule, end: e.target.value })} className={cn(selectClass(), 'mt-1')} />
              </label>
            </div>
          )}
        </Section>
      )}

      <Section title="Video" hint="Pemilihan video otomatis (seperti default Seller Center).">
        <div className="space-y-3">
          <Toggle
            on={value.affiliate_posts_enabled}
            onChange={(v) => set({ affiliate_posts_enabled: v })}
            label="Pakai video affiliate"
            desc="Video kreator affiliate yang sudah diizinkan ikut dipakai"
          />
          <Toggle
            on={value.accelerate_testing_for_new_videos}
            onChange={(v) => set({ accelerate_testing_for_new_videos: v })}
            label="Percepat uji video baru"
            desc="Video baru diberi tayangan lebih cepat"
          />
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-foreground">
                Akun TikTok {identities.length > 0 && <span className="font-normal text-muted-foreground">({value.identity_list.length}/{identities.length})</span>}
              </p>
              {identities.length > 0 && (
                <button
                  type="button"
                  onClick={() => set({ identity_list: allPicked ? [] : identities.slice(0, MAX_IDENTITIES).map(identityRef) })}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {allPicked ? 'Kosongkan' : identities.length > MAX_IDENTITIES ? `Pilih ${MAX_IDENTITIES} teratas` : 'Pilih semua'}
                </button>
              )}
            </div>
            {loading && !identities.length ? (
              <p className="text-xs text-muted-foreground">Memuat akun…</p>
            ) : identities.length === 0 ? (
              <p className="text-xs text-muted-foreground">Tidak ada akun — video produk dari gambar produk.</p>
            ) : (
              <div className="space-y-1.5">
                {identities.map((i) => {
                  const k = identityKey(i)
                  const on = pickedIds.has(k)
                  const flagged = !identityUsable(i)
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => toggleIdentity(i)}
                      className={cn('flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm', on ? 'border-primary bg-primary/8' : 'border-border hover:bg-muted/60')}
                    >
                      <span className={cn('grid h-4 w-4 flex-shrink-0 place-items-center rounded border', on ? 'border-primary bg-primary text-white' : 'border-input')}>
                        {on && <Check className="h-3 w-3" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {i.display_name ?? i.user_name ?? i.identity_id}
                        {i.user_name && <span className="text-muted-foreground"> @{i.user_name}</span>}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{i.identity_type === 'TTS_TT' ? 'Akun resmi toko' : i.identity_type === 'BC_AUTH_TT' ? 'Akun BC' : 'Akun TikTok'}</span>
                      {i.used_by && (
                        <span className="rounded bg-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-success" title={`Dipakai campaign ${i.used_by}`}>
                          dipakai tim
                        </span>
                      )}
                      {flagged && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground" title="Status dari TikTok — tetap bisa dicentang">
                          {i.unavailable_reason === 'OCCUPIED' ? 'juga di iklan lain' : i.unavailable_reason === 'UNAUTHORIZED' ? 'belum diizinkan' : 'tidak tersedia'}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
            {identities.length > 0 && (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Maksimal {MAX_IDENTITIES} akun per campaign. Akun yang ditolak TikTok (mis. belum diberi izin) otomatis dilewati — campaign tetap dibuat dengan akun yang bisa dipakai, dan akun yang dilewati disebut di hasilnya.
              </p>
            )}
          </div>
        </div>
      </Section>
    </div>
  )
}

function ProductRow({
  id,
  title,
  price,
  image,
  occupiedBy,
  on,
  onClick,
}: {
  id: string
  title: string | null
  price?: string | null
  image?: string | null
  occupiedBy?: string
  on: boolean
  onClick: () => void
}) {
  return (
    <button type="button" onClick={onClick} className={cn('flex w-full items-center gap-2.5 border-b border-border/60 px-3 py-2 text-left last:border-0', on ? 'bg-primary/6' : 'hover:bg-muted/50')}>
      <span className={cn('grid h-4 w-4 flex-shrink-0 place-items-center rounded border', on ? 'border-primary bg-primary text-white' : 'border-input')}>{on && <Check className="h-3 w-3" />}</span>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="h-9 w-9 flex-shrink-0 rounded object-cover" loading="lazy" />
      ) : (
        <span className="h-9 w-9 flex-shrink-0 rounded bg-muted" />
      )}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm text-foreground">{title ?? id}</span>
        <span className="block text-[11px] text-muted-foreground">
          ID {id}
          {price ? ` · ${rupiah(Number(price))}` : ''}
        </span>
      </span>
      {occupiedBy && <span className="max-w-28 truncate rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-semibold text-warning" title={`Dipakai campaign aktif: ${occupiedBy}`}>dipakai: {occupiedBy}</span>}
    </button>
  )
}
