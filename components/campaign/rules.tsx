'use client'

import { useState } from 'react'
import { AlertTriangle, Clock, FlaskConical, Pencil, Plus, Power, Trash2, Zap } from 'lucide-react'
import { Badge, Button, Modal } from '@/components/ui'
import { selectClass } from '@/components/ui'
import { useToast } from '@/components/toast'
import { errorMessage, useQuery } from '@/lib/data'
import { decimal, rupiah, todayWIB } from '@/lib/format'
import { cn } from '@/lib/cn'
import { updateTimeLabel } from '@/components/update-status'
import {
  DAY_LABELS,
  deleteRule,
  emptyConfig,
  fetchExecutor,
  fetchOptions,
  fetchRules,
  renderName,
  saveRule,
  setAllRules,
  setRuleEnabled,
  validateConfig,
  type CampaignConfig,
  type DisableConfig,
  type Rule,
} from '@/lib/tiktok/campaign'
import { CampaignFields, Toggle } from './campaign-fields'

const hhmm = (t: string) => t.slice(0, 5)

function daysLabel(days: number[] | null) {
  if (!days || days.length === 0 || days.length === 7) return 'Setiap hari'
  return days
    .slice()
    .sort()
    .map((d) => DAY_LABELS[d - 1])
    .join(', ')
}

function ruleSummary(r: Rule) {
  const c = r.config
  if (r.kind === 'disable') {
    const m = c.match ?? 'old_date'
    return m === 'all' ? 'Matikan semua campaign aktif' : m === 'contains' ? `Matikan campaign aktif yang namanya berisi "${c.contains ?? ''}"` : 'Matikan campaign aktif yang namanya berisi tanggal sebelum hari ini'
  }
  const prod = c.product_specific_type === 'ALL' ? 'semua produk' : `${c.item_group_ids?.length ?? 0} produk`
  return `Buat "${renderName(c.campaign_name ?? '')}" · ${prod} · budget ${rupiah(c.budget ?? null)} · ROI ${decimal(c.roas_bid ?? null, 2)}`
}

export function Rules({ brand, canEdit }: { brand: string; canEdit: boolean }) {
  const toast = useToast()
  const [ver, setVer] = useState(0)
  const [editing, setEditing] = useState<Rule | 'new-create' | 'new-disable' | null>(null)
  const [del, setDel] = useState<Rule | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const q = useQuery(`rules|${ver}`, fetchRules, { keepPrevious: true })
  const ex = useQuery(`executor|${ver}`, async () => ({ info: await fetchExecutor(), at: Date.now() }), { keepPrevious: true })
  const rules = (q.data ?? []).filter((r) => r.brand === brand)
  const anyEnabled = (q.data ?? []).some((r) => r.enabled)

  const exInfo = ex.data?.info ?? null
  // umur diukur saat data diambil (bukan saat render) supaya render tetap murni
  const exAge = exInfo?.last_run_at && ex.data ? ex.data.at - new Date(exInfo.last_run_at).getTime() : null
  const exStale = exAge === null || exAge > 5 * 60_000

  const run = async (key: string, fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(key)
    try {
      await fn()
      toast.show(okMsg, 'ok')
      setVer((v) => v + 1)
    } catch (e) {
      toast.show(errorMessage(e), 'bad')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-3">
      <div
        className={cn(
          'flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs',
          exStale ? 'border-destructive/30 bg-destructive/8 text-destructive' : 'border-border bg-card text-muted-foreground',
        )}
      >
        <Zap className="h-4 w-4" />
        {exInfo?.last_run_at ? (
          <span>
            Eksekutor server terakhir jalan <b>{updateTimeLabel(exInfo.last_run_at, todayWIB())}</b>
            {exStale ? ' — terlambat, aturan tidak akan jalan sampai server pulih' : ' (cek tiap menit)'}
            {exInfo.last_ok === false && !exStale && ' · ada error terakhir, lihat Riwayat'}
          </span>
        ) : (
          <span>Eksekutor server belum pernah jalan — aturan belum akan dieksekusi.</span>
        )}
        {canEdit && anyEnabled && (
          <Button variant="destructive" size="sm" className="ml-auto" loading={busy === 'all'} onClick={() => run('all', () => setAllRules(false), 'Semua aturan (semua brand) dimatikan')}>
            <Power /> Matikan semua aturan
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <p className="text-sm text-muted-foreground">
          Aturan jalan sekali sehari pada jam WIB yang dipilih. Pada jam yang sama, aturan <b>matikan</b> dijalankan dulu sebelum <b>buat</b>.
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2 sm:ml-auto sm:flex-nowrap">
            <Button variant="outline" size="sm" onClick={() => setEditing('new-disable')}>
              <Plus /> Aturan matikan
            </Button>
            <Button size="sm" onClick={() => setEditing('new-create')}>
              <Plus /> Aturan buat campaign
            </Button>
          </div>
        )}
      </div>

      {q.error && <p className="text-sm text-destructive">{q.error}</p>}

      {q.loading && !q.data ? (
        <div className="h-24 animate-pulse rounded-xl border border-border/70 bg-card" />
      ) : rules.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">Belum ada aturan untuk {brand}.</div>
      ) : (
        <div className="space-y-2">
          {rules.map((r) => (
            <div key={r.id} className={cn('rounded-xl border bg-card p-3.5 shadow-sm', r.enabled ? 'border-border' : 'border-border opacity-60')}>
              <div className="flex items-start gap-3">
                <div className="grid h-12 w-14 flex-shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <span className="text-base font-bold tabular-nums">{hhmm(r.run_time)}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">{r.name}</p>
                    <Badge tone={r.kind === 'create' ? 'primary' : 'warning'}>{r.kind === 'create' ? 'Buat' : 'Matikan'}</Badge>
                    {r.dry_run && (
                      <Badge tone="neutral">
                        <FlaskConical /> Uji coba
                      </Badge>
                    )}
                    {!r.enabled && <Badge tone="neutral">Nonaktif</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <Clock className="mr-1 inline h-3 w-3" />
                    {daysLabel(r.days)} · {ruleSummary(r)}
                  </p>
                  {r.last_run_at && (
                    <p className={cn('mt-1 text-xs', r.last_ok === false ? 'text-destructive' : 'text-muted-foreground')}>
                      {r.last_ok === false ? <AlertTriangle className="mr-1 inline h-3 w-3" /> : null}
                      Terakhir {updateTimeLabel(r.last_run_at, todayWIB())}: {r.last_message}
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="flex flex-shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-1.5">
                    <div className="w-9"><Toggle on={r.enabled} onChange={(v) => run(r.id, () => setRuleEnabled(r.id, v), v ? "Aturan diaktifkan" : "Aturan dinonaktifkan")} label="" /></div>
                    <Button variant="ghost" size="sm" onClick={() => setEditing(r)} aria-label="Ubah">
                      <Pencil />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDel(r)} aria-label="Hapus">
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <RuleEditor
          brand={brand}
          rule={typeof editing === 'string' ? null : editing}
          kind={typeof editing === 'string' ? (editing === 'new-create' ? 'create' : 'disable') : editing.kind}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setVer((v) => v + 1)
          }}
        />
      )}

      <Modal
        open={!!del}
        onClose={() => setDel(null)}
        title="Hapus aturan?"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDel(null)}>
              Batal
            </Button>
            <Button
              variant="destructive"
              loading={busy === del?.id}
              onClick={() => del && run(del.id, () => deleteRule(del.id), 'Aturan dihapus').then(() => setDel(null))}
            >
              Hapus
            </Button>
          </div>
        }
      >
        <p className="text-sm">{del?.name}</p>
      </Modal>
    </div>
  )
}

function RuleEditor({
  brand,
  rule,
  kind,
  onClose,
  onSaved,
}: {
  brand: string
  rule: Rule | null
  kind: Rule['kind']
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(rule?.name ?? (kind === 'create' ? `Buat campaign ${brand}` : `Matikan campaign lama ${brand}`))
  const [time, setTime] = useState(rule ? hhmm(rule.run_time) : kind === 'create' ? '01:00' : '00:55')
  const [days, setDays] = useState<number[]>(rule?.days ?? [1, 2, 3, 4, 5, 6, 7])
  const [dry, setDry] = useState(rule?.dry_run ?? false)
  const [enabled, setEnabled] = useState(rule?.enabled ?? true)
  const [cfg, setCfg] = useState<CampaignConfig>(() => ({ ...emptyConfig(), campaign_name: `${brand.toLowerCase()} {ddmm}`, ...(rule?.kind === 'create' ? (rule.config as CampaignConfig) : {}) }))
  const [dis, setDis] = useState<DisableConfig>({ match: (rule?.config.match as DisableConfig['match']) ?? 'old_date', contains: rule?.config.contains ?? '' })
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const items = kind === 'create' && cfg.product_specific_type === 'CUSTOMIZED_PRODUCTS' ? cfg.item_group_ids.slice(0, 50) : []
  const opt = useQuery(kind === 'create' ? `rule-opt|${brand}|${items.join(',')}` : null, () => fetchOptions(brand, items), { keepPrevious: true })

  const toggleDay = (d: number) => setDays((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]))

  const save = async () => {
    if (!name.trim()) return setErr('Nama aturan wajib diisi')
    if (!/^\d{2}:\d{2}$/.test(time)) return setErr('Jam tidak valid')
    if (days.length === 0) return setErr('Pilih minimal 1 hari')
    if (kind === 'create') {
      const v = validateConfig({ ...cfg, campaign_name: renderName(cfg.campaign_name) || cfg.campaign_name })
      if (v) return setErr(v)
    }
    if (kind === 'disable' && dis.match === 'contains' && !dis.contains?.trim()) return setErr('Isi teks yang dicari di nama campaign')
    setErr(null)
    setSaving(true)
    try {
      const config =
        kind === 'create'
          ? { ...cfg, identity_list: cfg.identity_list.map(({ identity_id, identity_type, identity_authorized_bc_id, display_name }) => ({ identity_id, identity_type, identity_authorized_bc_id, display_name })) }
          : { match: dis.match, ...(dis.match === 'contains' ? { contains: dis.contains?.trim() } : {}) }
      await saveRule({ id: rule?.id ?? null, brand, kind, name: name.trim(), enabled, dry_run: dry, run_time: time, days, config })
      onSaved()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size={kind === 'create' ? 'xl' : 'md'}
      title={`${rule ? 'Ubah' : 'Tambah'} aturan ${kind === 'create' ? 'buat campaign' : 'matikan campaign'} — ${brand}`}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {err && <span className="mr-auto text-xs text-destructive">{err}</span>}
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button loading={saving} onClick={save}>
            Simpan aturan
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Nama aturan</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className={selectClass()} maxLength={120} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Jam (WIB)</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={cn(selectClass(), 'tabular-nums')} />
          </label>
        </div>
        <div>
          <span className="mb-1.5 block text-sm font-medium">Hari</span>
          <div className="flex flex-wrap gap-1.5">
            {DAY_LABELS.map((l, i) => (
              <button
                key={l}
                type="button"
                onClick={() => toggleDay(i + 1)}
                className={cn('rounded-lg border px-3 py-1.5 text-xs font-medium', days.includes(i + 1) ? 'border-primary bg-primary text-primary-foreground tactile' : 'border-border text-muted-foreground hover:bg-muted')}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2.5 rounded-xl border border-border p-4">
          <Toggle on={enabled} onChange={setEnabled} label="Aktif" />
          <Toggle on={dry} onChange={setDry} label="Uji coba" desc="Hanya dicatat di Riwayat apa yang akan dilakukan — tidak dikirim ke TikTok" />
        </div>

        {kind === 'disable' ? (
          <div className="space-y-2 rounded-xl border border-border p-4">
            <p className="text-sm font-semibold">Campaign yang dimatikan (hanya yang sedang aktif)</p>
            {(
              [
                ['old_date', 'Nama berisi tanggal sebelum hari ini', 'mis. "ghazal raudhah 1112" dimatikan pada 12/12'],
                ['all', 'Semua campaign aktif', 'semua campaign GMV Max aktif di toko ini'],
                ['contains', 'Nama berisi teks…', 'cocokkan sebagian nama, tidak peka huruf besar/kecil'],
              ] as const
            ).map(([k, t, d]) => (
              <button
                key={k}
                type="button"
                onClick={() => setDis({ ...dis, match: k })}
                className={cn('flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left', dis.match === k ? 'border-primary bg-primary/8' : 'border-border hover:bg-muted/60')}
              >
                <span className={cn('mt-0.5 grid h-4 w-4 place-items-center rounded-full border', dis.match === k ? 'border-primary' : 'border-input')}>
                  {dis.match === k && <span className="h-2 w-2 rounded-full bg-primary" />}
                </span>
                <span>
                  <span className="block text-sm font-medium">{t}</span>
                  <span className="block text-xs text-muted-foreground">{d}</span>
                </span>
              </button>
            ))}
            {dis.match === 'contains' && <input value={dis.contains ?? ''} onChange={(e) => setDis({ ...dis, contains: e.target.value })} className={selectClass()} placeholder="mis. raudhah" />}
          </div>
        ) : (
          <CampaignFields
            value={cfg}
            onChange={setCfg}
            options={opt.data ?? null}
            loading={opt.loading}
            error={opt.error}
            schedule={null}
            nameHint={
              <p className="text-xs text-muted-foreground">
                Pakai <code>{'{ddmm}'}</code> <code>{'{dd}'}</code> <code>{'{mm}'}</code> <code>{'{yyyy}'}</code> untuk tanggal saat dibuat. Hari ini jadi:{' '}
                <b className="text-foreground">{renderName(cfg.campaign_name) || '—'}</b>
              </p>
            }
          />
        )}
      </div>
    </Modal>
  )
}
