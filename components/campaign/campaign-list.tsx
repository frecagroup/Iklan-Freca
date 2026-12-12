'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, CalendarClock, Pencil, Plus, Power, RefreshCw } from 'lucide-react'
import { Badge, Button, Modal } from '@/components/ui'
import { RupiahInput } from '@/components/form'
import { useToast } from '@/components/toast'
import { errorMessage, useQuery } from '@/lib/data'
import { decimal, integer, rupiah, tanggal, todayWIB } from '@/lib/format'
import { cn } from '@/lib/cn'
import { updateTimeLabel } from '@/components/update-status'
import {
  campaignAction,
  emptyConfig,
  fetchCampaigns,
  fetchOptions,
  isOldDated,
  utcStr,
  validateConfig,
  wibLocalToUtc,
  type Campaign,
  type CampaignConfig,
} from '@/lib/tiktok/campaign'
import { CampaignFields, type Schedule } from './campaign-fields'

type Filter = 'aktif' | 'semua'

function statusBadge(c: Campaign) {
  if (c.operation_status === 'ENABLE') return <Badge tone="success">Aktif</Badge>
  if (c.operation_status === 'DISABLE') return <Badge tone="neutral">Mati</Badge>
  return <Badge tone="warning">{c.operation_status || '—'}</Badge>
}

function createdLabel(c: Campaign) {
  const d = utcStr(c.create_time)
  return d ? updateTimeLabel(d, todayWIB()) : '—'
}

export function CampaignList({ brand, canEdit }: { brand: string; canEdit: boolean }) {
  const toast = useToast()
  const [ver, setVer] = useState(0)
  const [filter, setFilter] = useState<Filter>('aktif')
  const [busy, setBusy] = useState<string | null>(null)
  const [creating, setCreating] = useState<CampaignConfig | null>(null)
  const [editing, setEditing] = useState<Campaign | null>(null)
  const [confirm, setConfirm] = useState<{ c: Campaign; to: 'enable' | 'disable' } | null>(null)

  const q = useQuery(`campaigns|${brand}|${ver}`, () => fetchCampaigns(brand), { keepPrevious: true })
  const all = useMemo(() => q.data?.campaigns ?? [], [q.data])
  const rows = filter === 'aktif' ? all.filter((c) => c.operation_status === 'ENABLE') : all.slice(0, 60)
  const activeCount = all.filter((c) => c.operation_status === 'ENABLE').length

  const doStatus = async (c: Campaign, to: 'enable' | 'disable') => {
    setBusy(c.campaign_id)
    try {
      const r = await campaignAction({ action: to, brand, campaign_id: c.campaign_id, campaign_name: c.campaign_name })
      toast.show(r.message, 'ok')
      setVer((v) => v + 1)
    } catch (e) {
      toast.show(errorMessage(e), 'bad')
    } finally {
      setBusy(null)
      setConfirm(null)
    }
  }

  // campaign terakhir sebagai titik awal form "Buat campaign" (mirip "duplikat" di Seller Center)
  const startCreate = (from?: Campaign) => {
    const cfg = emptyConfig()
    if (from) {
      cfg.item_group_ids = [...from.item_group_ids]
      cfg.product_specific_type = from.product_specific_type === 'ALL' ? 'ALL' : 'CUSTOMIZED_PRODUCTS'
      cfg.budget = from.budget ?? 0
      cfg.roas_bid = from.roas_bid ?? 0
      cfg.campaign_name = from.campaign_name.replace(/(?<!\d)\d{4}(?!\d)/, todayWIB().slice(8, 10) + todayWIB().slice(5, 7))
    }
    setCreating(cfg)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex gap-1 rounded-lg border border-border bg-card p-1">
          {(
            [
              ['aktif', `Aktif (${activeCount})`],
              ['semua', 'Semua'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={cn('rounded-md px-3 py-1.5 text-xs font-medium', filter === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
            >
              {l}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={() => setVer((v) => v + 1)} loading={q.loading && !!q.data}>
          <RefreshCw /> Muat ulang
        </Button>
        {q.data?.account && (
          <span className="text-xs text-muted-foreground">
            Akun GMV Max: <b className="font-medium text-foreground">{q.data.account.advertiser_name ?? q.data.account.advertiser_id}</b>
          </span>
        )}
        {canEdit && (
          <Button size="sm" className="ml-auto" onClick={() => startCreate()}>
            <Plus /> Buat campaign
          </Button>
        )}
      </div>

      {q.error && (
        <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" /> {q.error}
        </p>
      )}
      {q.data?.warning && <p className="text-xs text-warning">{q.data.warning}</p>}

      {q.loading && !q.data ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : rows.length === 0 && !q.error ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          {filter === 'aktif' ? 'Tidak ada campaign aktif.' : 'Belum ada campaign.'}
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((c) => {
            const on = c.operation_status === 'ENABLE'
            const old = on && isOldDated(c.campaign_name)
            return (
              <div key={c.campaign_id} className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 break-words text-sm font-semibold text-foreground">{c.campaign_name}</p>
                      {statusBadge(c)}
                      {old && <Badge tone="warning">tanggal lama</Badge>}
                    </div>
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      <span>Dibuat {createdLabel(c)}</span>
                      {c.detail && (
                        <>
                          <span>Budget {rupiah(c.budget)}/hari</span>
                          <span>Target ROI {c.roas_bid == null ? '—' : decimal(c.roas_bid, 2)}</span>
                          <span>{c.product_specific_type === 'ALL' ? 'Semua produk' : `${integer(c.item_group_ids.length)} produk`}</span>
                        </>
                      )}
                      <span className="tabular-nums">ID {c.campaign_id}</span>
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {c.detail && (
                        <>
                          <Button variant="outline" size="sm" onClick={() => setEditing(c)} disabled={busy !== null}>
                            <Pencil /> Ubah
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => startCreate(c)} disabled={busy !== null} title="Buat campaign baru dengan setelan ini">
                            <CalendarClock /> Duplikat
                          </Button>
                        </>
                      )}
                      <Button
                        variant={on ? 'destructive' : 'primary'}
                        size="sm"
                        loading={busy === c.campaign_id}
                        disabled={busy !== null && busy !== c.campaign_id}
                        onClick={() => setConfirm({ c, to: on ? 'disable' : 'enable' })}
                      >
                        <Power /> {on ? 'Matikan' : 'Nyalakan'}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.to === 'disable' ? 'Matikan campaign?' : 'Nyalakan campaign?'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Batal
            </Button>
            <Button variant={confirm?.to === 'disable' ? 'destructive' : 'primary'} loading={!!busy} onClick={() => confirm && doStatus(confirm.c, confirm.to)}>
              {confirm?.to === 'disable' ? 'Matikan' : 'Nyalakan'}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-foreground">
          <b>{confirm?.c.campaign_name}</b>
        </p>
        {confirm?.to === 'enable' && (
          <p className="mt-2 text-xs text-muted-foreground">Kalau produknya sedang dipakai campaign aktif lain, TikTok akan menolak.</p>
        )}
      </Modal>

      {creating && (
        <CreateModal
          brand={brand}
          initial={creating}
          onClose={() => setCreating(null)}
          onDone={() => {
            setCreating(null)
            setVer((v) => v + 1)
          }}
        />
      )}
      {editing && (
        <EditModal
          brand={brand}
          c={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null)
            setVer((v) => v + 1)
          }}
        />
      )}
    </div>
  )
}

function CreateModal({ brand, initial, onClose, onDone }: { brand: string; initial: CampaignConfig; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [cfg, setCfg] = useState<CampaignConfig>(initial)
  const [schedule, setSchedule] = useState<Schedule>({ mode: 'now', start: '', end: '' })
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const items = cfg.product_specific_type === 'CUSTOMIZED_PRODUCTS' ? cfg.item_group_ids.slice(0, 50) : []
  const opt = useQuery(`campaign-opt|${brand}|${items.join(',')}`, () => fetchOptions(brand, items), { keepPrevious: true })
  const [identityDefaulted, setIdentityDefaulted] = useState(false)

  // default akun TikTok = semua akun yang tersedia (seperti Seller Center)
  if (!identityDefaulted && opt.data && cfg.identity_list.length === 0) {
    setIdentityDefaulted(true)
    const avail = opt.data.identities.filter((i) => i.product_gmv_max_available)
    if (avail.length) {
      setCfg({
        ...cfg,
        identity_list: avail.map((i) => ({
          identity_id: i.identity_id,
          identity_type: i.identity_type,
          identity_authorized_bc_id: i.identity_authorized_bc_id,
          display_name: i.display_name,
        })),
      })
    }
  }

  const occupiedPicked = cfg.item_group_ids.filter((id) => opt.data?.occupied[id])

  const submit = async () => {
    const v = validateConfig(cfg)
    if (v) return setErr(v)
    let start: string | null = null
    let end: string | null = null
    if (schedule.mode === 'custom') {
      start = wibLocalToUtc(schedule.start)
      end = schedule.end ? wibLocalToUtc(schedule.end) : null
      if (!start) return setErr('Isi waktu mulai')
    }
    setErr(null)
    setSaving(true)
    try {
      const r = await campaignAction({ action: 'create', brand, config: cfg, schedule_start: start, schedule_end: end })
      toast.show(r.message, 'ok')
      onDone()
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
      size="xl"
      title={`Buat campaign GMV Max — ${brand}`}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {occupiedPicked.length > 0 && (
            <span className="mr-auto text-xs text-warning">{occupiedPicked.length} produk masih dipakai campaign aktif — matikan dulu campaign itu.</span>
          )}
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button loading={saving} onClick={submit}>
            Terbitkan
          </Button>
        </div>
      }
    >
      <CampaignFields
        value={cfg}
        onChange={setCfg}
        options={opt.data ?? null}
        loading={opt.loading}
        error={err ?? opt.error}
        schedule={schedule}
        onSchedule={setSchedule}
      />
      {opt.data?.account && (
        <p className="mt-3 text-xs text-muted-foreground">
          Toko <b>{opt.data.account.store_name ?? opt.data.account.store_id}</b> · akun iklan <b>{opt.data.account.advertiser_name ?? opt.data.account.advertiser_id}</b>
        </p>
      )}
    </Modal>
  )
}

function EditModal({ brand, c, onClose, onDone }: { brand: string; c: Campaign; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [budget, setBudget] = useState<number | null>(c.budget)
  const [roi, setRoi] = useState(c.roas_bid == null ? '' : String(c.roas_bid).replace('.', ','))
  const [saving, setSaving] = useState(false)
  const roiNum = Number(roi.replace(',', '.'))

  const save = async () => {
    const body: { budget?: number; roas_bid?: number } = {}
    if (budget && budget !== c.budget) body.budget = budget
    if (roi && roiNum > 0 && roiNum !== c.roas_bid) body.roas_bid = roiNum
    if (!body.budget && !body.roas_bid) return onClose()
    setSaving(true)
    try {
      const r = await campaignAction({ action: 'update', brand, campaign_id: c.campaign_id, campaign_name: c.campaign_name, ...body })
      toast.show(r.message, 'ok')
      onDone()
    } catch (e) {
      toast.show(errorMessage(e), 'bad')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Ubah campaign"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button loading={saving} onClick={save}>
            Simpan
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm font-semibold text-foreground">{c.campaign_name}</p>
      <div className="space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Budget harian</span>
          <RupiahInput value={budget} onChange={setBudget} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Target ROI</span>
          <input
            inputMode="decimal"
            value={roi}
            onChange={(e) => setRoi(e.target.value.replace(/[^\d.,]/g, ''))}
            className="w-full rounded-lg border border-input bg-background px-3.5 py-2.5 text-sm tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-ring/40"
          />
        </label>
        <p className="text-xs text-muted-foreground">Dibuat {c.create_time ? tanggal(todayWIB(utcStr(c.create_time) ?? new Date())) : '—'}</p>
      </div>
    </Modal>
  )
}
