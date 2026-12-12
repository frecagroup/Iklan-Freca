'use client'

import { useState } from 'react'
import { AlertTriangle, ExternalLink, Info, Pencil, Wallet } from 'lucide-react'
import { Badge, Button, Card, Modal } from '@/components/ui'
import { RupiahInput } from '@/components/form'
import { useToast } from '@/components/toast'
import { errorMessage, useQuery } from '@/lib/data'
import { decimal, rupiah, todayWIB } from '@/lib/format'
import { cn } from '@/lib/cn'
import { fetchIsCreativeEditor } from '@/lib/creative'
import { updateTimeLabel } from '@/components/update-status'
import { BRANDS } from '@/lib/metrics'
import { fetchSaldo, setSaldo, type SaldoRow } from '@/lib/tiktok/campaign'

/**
 * Saldo iklan TikTok per brand / akun iklan.
 * Akun Selow/Fey dikelola Business Center agency → angka "Remaining" Budget Manager tidak bisa dibaca API.
 * Tim mengisi angka Remaining dari Ads Manager (Billing → Payment) saat top-up; server lalu menguranginya
 * dengan spend GMV Max per jam sejak angka itu diisi (diperbarui tiap 15 menit).
 */
const LOW_DAYS = 2

const paymentUrl = (id: string) => `https://ads.tiktok.com/i18n/account/payment?aadvid=${id}`

function daysLeft(r: SaldoRow): number | null {
  if (r.remaining_est == null || !r.spend_24h || r.spend_24h <= 0) return null
  return r.remaining_est / r.spend_24h
}

export default function SaldoPage() {
  const [ver, setVer] = useState(0)
  const [edit, setEdit] = useState<SaldoRow | null>(null)
  const q = useQuery(`saldo|${ver}`, fetchSaldo, { keepPrevious: true })
  const ed = useQuery('creative-editor', fetchIsCreativeEditor)
  const canEdit = ed.data === true
  const rows = q.data ?? []
  const today = todayWIB()

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
        <span>
          Saldo = <b className="text-foreground">Remaining</b> di Budget Manager (Ads Manager → Billing → Payment). Isi angkanya setiap habis top-up; setelah itu
          dashboard menguranginya otomatis dengan spend GMV Max per jam (diperbarui tiap 15 menit). Angka bisa sedikit beda dari Ads Manager karena data spend
          TikTok telat beberapa menit.
        </span>
      </p>
      {q.error && <p className="text-sm text-destructive">{q.error}</p>}
      {q.loading && !q.data ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl border border-border/70 bg-card" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          Daftar akun iklan belum ada — eksekutor server belum sync (±15 menit setelah dipasang).
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {BRANDS.map((b) => {
            const list = rows.filter((r) => r.brand === b)
            if (!list.length) return null
            const total = list.reduce((s, r) => s + (r.remaining_est ?? 0), 0)
            const known = list.some((r) => r.remaining_est != null)
            return (
              <Card key={b} className="overflow-hidden">
                <div className="flex items-center gap-3 border-b border-border px-4 py-3">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-primary/12 text-primary">
                    <Wallet className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-foreground">{b}</p>
                    <p className="text-xs text-muted-foreground">{list.length} akun iklan</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] text-muted-foreground">Total saldo</p>
                    <p className="text-lg font-bold tabular-nums text-foreground">{known ? rupiah(total) : '—'}</p>
                  </div>
                </div>
                <div className="divide-y divide-border/70">
                  {list.map((r) => {
                    const dl = daysLeft(r)
                    const low = (dl !== null && dl < LOW_DAYS) || (r.remaining_est !== null && r.remaining_est <= 0)
                    return (
                      <div key={r.advertiser_id} className="px-4 py-3">
                        <div className="flex flex-wrap items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="truncate text-sm font-semibold text-foreground">{r.advertiser_name ?? r.advertiser_id}</p>
                              {r.is_gmv_max && <Badge tone="primary">GMV Max</Badge>}
                            </div>
                            <a href={paymentUrl(r.advertiser_id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary">
                              {r.advertiser_id} <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                          <div className="text-right">
                            <p className={cn('text-base font-bold tabular-nums', low ? 'text-destructive' : 'text-foreground')}>{rupiah(r.remaining_est)}</p>
                            {dl !== null && <p className={cn('text-[11px]', low ? 'font-semibold text-destructive' : 'text-muted-foreground')}>cukup ±{decimal(dl, 1)} hari</p>}
                          </div>
                          {canEdit && (
                            <Button variant="ghost" size="sm" onClick={() => setEdit(r)} aria-label="Perbarui saldo">
                              <Pencil />
                            </Button>
                          )}
                        </div>
                        {r.input_at ? (
                          <p className="mt-1.5 text-[11px] text-muted-foreground">
                            Diisi {rupiah(r.remaining_input)} pada {updateTimeLabel(r.input_at, today)}
                            {r.input_by ? ` oleh ${r.input_by}` : ''} · spend sejak itu {rupiah(r.spend_since)} · spend hari ini {rupiah(r.spend_today)}
                            {r.computed_at ? ` · dihitung ${updateTimeLabel(r.computed_at, today)}` : ''}
                          </p>
                        ) : (
                          <p className="mt-1.5 text-[11px] text-muted-foreground">Belum diisi — salin angka Remaining dari Ads Manager.</p>
                        )}
                        {r.note && r.note !== 'baru diinput' && (
                          <p className="mt-1 flex items-start gap-1 text-[11px] text-warning">
                            <AlertTriangle className="mt-px h-3 w-3 flex-shrink-0" /> {r.note}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </Card>
            )
          })}
        </div>
      )}
      {edit && <SaldoEditor row={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setVer((v) => v + 1) }} />}
    </div>
  )
}

function SaldoEditor({ row, onClose, onSaved }: { row: SaldoRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [val, setVal] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    if (val === null) return
    setSaving(true)
    try {
      await setSaldo(row.advertiser_id, val)
      toast.show('Saldo disimpan', 'ok')
      onSaved()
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
      title={`Perbarui saldo — ${row.advertiser_name ?? row.advertiser_id}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button loading={saving} disabled={val === null} onClick={save}>
            Simpan
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Buka{' '}
          <a href={paymentUrl(row.advertiser_id)} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
            Ads Manager → Payment <ExternalLink className="inline h-3 w-3" />
          </a>{' '}
          lalu salin angka <b>Remaining</b> di kotak Budget.
        </p>
        <RupiahInput value={val} onChange={setVal} autoFocus placeholder="mis. 5.759.974" />
      </div>
    </Modal>
  )
}
