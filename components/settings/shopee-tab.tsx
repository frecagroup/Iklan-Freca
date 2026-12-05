'use client'

import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Link2, Megaphone, ShoppingBag, Unplug } from 'lucide-react'
import { Badge, Button, Card, Modal } from '../ui'
import { ErrorBox } from '../metrics-view'
import { useToast } from '../toast'
import { errorMessage, useQuery } from '@/lib/data'
import { jamWIB, tanggal, todayWIB } from '@/lib/format'
import { APP_INFO, disconnectShopee, fetchShopee, SHOPEE_APPS, type ShopeeApp, type ShopeeConnection } from '@/lib/shopee/client'
import { cn } from '@/lib/cn'

const APP_ICON: Record<ShopeeApp, typeof ShoppingBag> = { shop: ShoppingBag, ads: Megaphone }

const waktu = (ts: string | null | undefined) => (ts ? `${tanggal(todayWIB(new Date(ts)), false)} ${jamWIB(ts)}` : '—')

function tokenState(c: ShopeeConnection, nowMs: number): { tone: 'success' | 'warning' | 'destructive'; label: string } {
  if (c.status === 'error') return { tone: 'destructive', label: 'Error' }
  if (new Date(c.refresh_expires_at).getTime() <= nowMs) return { tone: 'destructive', label: 'Perlu hubungkan ulang' }
  if (new Date(c.access_expires_at).getTime() <= nowMs) return { tone: 'warning', label: 'Menunggu refresh' }
  return { tone: 'success', label: 'Aktif' }
}

function DisconnectModal({ conn, onClose, onDone }: { conn: ShopeeConnection; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      const ok = await disconnectShopee(conn.app, conn.env, conn.shop_id)
      toast.show(ok ? 'Koneksi diputus' : 'Koneksi sudah tidak ada', ok ? 'ok' : 'bad')
      onDone()
      onClose()
    } catch (e) {
      toast.show(errorMessage(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Putuskan koneksi toko?"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button variant="destructive" onClick={go} loading={busy}>
            Putuskan
          </Button>
        </div>
      }
    >
      <p className="text-sm text-muted-foreground">
        Token <b className="text-foreground">{conn.shop_name ?? `shop_id ${conn.shop_id}`}</b> untuk app{' '}
        <b className="text-foreground">{APP_INFO[conn.app].label}</b> ({conn.env}) dihapus dari database. Data dari toko ini berhenti ditarik
        sampai dihubungkan lagi. Izin di sisi Shopee tetap ada sampai dicabut dari Seller Centre.
      </p>
    </Modal>
  )
}

/** Hanya dirender untuk editor (halaman Pengaturan sudah menyaring non-editor). */
export function ShopeeTab() {
  const [ver, setVer] = useState(0)
  const { data, error } = useQuery(`shopee|${ver}`, fetchShopee, { keepPrevious: true })
  const [disconnecting, setDisconnecting] = useState<ShopeeConnection | null>(null)
  const [nowMs] = useState(() => Date.now())

  const env = data?.status.env
  const rows = (data?.connections ?? []).filter((c) => !env || c.env === env)
  const otherEnv = (data?.connections ?? []).length - rows.length

  return (
    <div className="space-y-4">
      {error && <ErrorBox message={error} />}

      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        Lingkungan:
        {env ? (
          <Badge tone={env === 'live' ? 'success' : 'warning'}>{env === 'live' ? 'Live (toko asli)' : 'Sandbox (toko test)'}</Badge>
        ) : (
          <span className="h-5 w-24 animate-pulse rounded-full bg-muted" />
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 md:gap-4">
        {SHOPEE_APPS.map((app) => {
          const Icon = APP_ICON[app]
          const info = APP_INFO[app]
          const configured = data?.status.configured[app]
          const count = rows.filter((c) => c.app === app).length
          return (
            <div
              key={app}
              className="min-w-0 rounded-xl border border-orange-500/20 bg-gradient-to-br from-orange-500/5 via-orange-500/10 to-orange-500/5 p-4 md:p-5"
            >
              <div className="flex items-start gap-3">
                <div className="inline-flex rounded-lg bg-orange-500/15 p-2 text-orange-600">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-foreground">{info.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {info.app} · {info.desc}
                  </p>
                  <p className="mt-1.5 text-xs font-medium text-foreground">{data ? `${count} toko terhubung` : '…'}</p>
                </div>
              </div>
              <div className="mt-3">
                {configured === false ? (
                  <p className="flex items-start gap-1.5 text-xs text-warning">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                    Partner ID/Key app ini belum diisi di Vercel env.
                  </p>
                ) : (
                  <a
                    href={`/api/shopee/connect/${app}`}
                    aria-disabled={!data}
                    className={cn(
                      'inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90',
                      !data && 'pointer-events-none opacity-50',
                    )}
                  >
                    <Link2 className="h-4 w-4" /> Hubungkan toko
                  </a>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Klik <b>Hubungkan toko</b> → login Seller Centre toko yang mau disambungkan di halaman Shopee → <b>Confirm Authorization</b>. Ulangi untuk
        tiap toko dan tiap app. Token diperbarui otomatis oleh Hermes di Mac Mini setiap jam.
      </p>

      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3">
          <h3 className="text-sm font-bold text-foreground">Toko terhubung</h3>
        </div>
        {!data && !error && <div className="h-40 animate-pulse bg-muted/40" />}
        {data && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-xs text-muted-foreground">
                  <th className="sticky-col bg-muted px-3 py-2.5 text-left font-semibold">Toko</th>
                  <th className="px-3 py-2.5 text-left font-semibold">App</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Status</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Token berlaku s/d</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Hubungkan ulang sebelum</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Dihubungkan</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                      Belum ada toko yang terhubung.
                    </td>
                  </tr>
                )}
                {rows.map((c) => {
                  const st = tokenState(c, nowMs)
                  return (
                    <tr key={`${c.app}-${c.env}-${c.shop_id}`} className="border-b border-border/70 last:border-0">
                      <td className="sticky-col bg-card px-3 py-2.5">
                        <p className="font-medium text-foreground">{c.shop_name ?? '—'}</p>
                        <p className="text-xs text-muted-foreground">
                          shop_id {c.shop_id}
                          {c.region ? ` · ${c.region}` : ''}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">{APP_INFO[c.app]?.label ?? c.app}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={st.tone}>
                          {st.tone === 'success' ? <CheckCircle2 /> : <AlertTriangle />} {st.label}
                        </Badge>
                        {c.last_error && <p className="mt-1 max-w-[220px] text-xs text-destructive">{c.last_error}</p>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{waktu(c.access_expires_at)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{waktu(c.refresh_expires_at)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground">
                        {[c.connected_by, waktu(c.connected_at)].filter(Boolean).join(' · ')}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive hover:text-white"
                          onClick={() => setDisconnecting(c)}
                        >
                          <Unplug className="h-3.5 w-3.5" /> Putuskan
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {otherEnv > 0 && (
        <p className="text-xs text-muted-foreground">
          {otherEnv} koneksi lain tersimpan untuk lingkungan {env === 'live' ? 'sandbox' : 'live'} (disembunyikan).
        </p>
      )}

      {disconnecting && <DisconnectModal conn={disconnecting} onClose={() => setDisconnecting(null)} onDone={() => setVer((v) => v + 1)} />}
    </div>
  )
}
