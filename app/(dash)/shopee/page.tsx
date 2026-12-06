'use client'

// Halaman khusus Shopee — data terpisah dari halaman TikTok (Ringkasan / Detail Brand / Tren / Komparasi tidak berubah).
import { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Info,
  Megaphone,
  MousePointerClick,
  Package,
  ShoppingCart,
  Store,
  Target,
  TrendingUp,
} from 'lucide-react'
import { PeriodFilter } from '@/components/period-filter'
import { ErrorBox, SkeletonGrid, StatCard } from '@/components/metrics-view'
import { LastUpdate } from '@/components/update-status'
import { Card } from '@/components/ui'
import { useDashboard, useQuery } from '@/lib/data'
import { decimal, eachDay, integer, percent, rupiah, tanggal } from '@/lib/format'
import {
  byDay,
  byProduct,
  byShop,
  fetchShopeeRows,
  lastUpdated,
  sumShopee,
  type ProductRow,
  type ShopeeTotals,
} from '@/lib/shopee/data'
import { cn } from '@/lib/cn'

export default function ShopeePage() {
  const { range, today, isEditor } = useDashboard()
  const { data: rows, error } = useQuery(`shopee|${range.from}|${range.to}`, () => fetchShopeeRows(range))
  const [shop, setShop] = useState<number | null>(null)

  const data = useMemo(() => {
    if (!rows) return null
    const shops = byShop(rows)
    const shown = shop === null ? rows : rows.filter((r) => r.shop_id === shop)
    return {
      total: sumShopee(rows),
      shops,
      products: byProduct(shown),
      days: byDay(shown, eachDay(range.from, range.to)).reverse(),
      updated: lastUpdated(rows),
    }
  }, [rows, shop, range.from, range.to])

  const shopName = data?.shops.find((s) => s.shop_id === shop)?.shop_name

  return (
    <div className="space-y-5">
      <PeriodFilter />
      {error && <ErrorBox message={error} />}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
          <span className="h-2.5 w-2.5 rounded-full bg-orange-500" /> Shopee
        </h2>
        {data && <span className="text-sm text-muted-foreground">{data.shops.length} toko</span>}
        {data?.updated && <LastUpdate ts={data.updated} className="basis-full sm:ml-auto sm:basis-auto" />}
      </div>

      {data && rows && rows.length === 0 && (
        <Card className="p-6 text-center text-sm text-muted-foreground">
          Belum ada data Shopee di periode ini. Data diisi otomatis tiap 30 menit untuk toko yang sudah dihubungkan
          {isEditor ? (
            <>
              {' '}
              di{' '}
              <Link href="/pengaturan?tab=shopee" className="font-medium text-primary hover:underline">
                Pengaturan → Shopee
              </Link>
            </>
          ) : null}
          .
        </Card>
      )}

      <section className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Total Shopee</h3>
        {data ? <ShopeeGrandTotal t={data.total} /> : <SkeletonGrid />}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Per Toko</h3>
        {data ? (
          data.shops.length > 0 && (
            <div className="grid gap-3 md:gap-4 lg:grid-cols-2">
              {data.shops.map((s) => (
                <button key={s.shop_id} onClick={() => setShop(shop === s.shop_id ? null : s.shop_id)} className="text-left">
                  <Card
                    className={cn(
                      'h-full p-4 transition-colors hover:border-orange-500/40 md:p-5',
                      shop === s.shop_id && 'border-orange-500 ring-1 ring-orange-500/40',
                    )}
                  >
                    <div className="mb-3 flex items-center gap-2">
                      <Store className="h-4 w-4 text-orange-600" />
                      <h4 className="truncate text-base font-bold text-foreground">{s.shop_name}</h4>
                      <span className="rounded bg-muted px-1.5 py-px text-[11px] font-medium text-muted-foreground">{s.brand}</span>
                      <span className="ml-auto text-xs text-muted-foreground">{shop === s.shop_id ? 'dipilih' : 'lihat produk'}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                      <Mini label="GMV" value={rupiah(s.gmv)} />
                      <Mini label="Spend" value={rupiah(s.spend)} />
                      <Mini label="ROAS" value={decimal(s.roas)} />
                      <Mini label="Order" value={integer(s.orders)} />
                      <Mini label="CPR" value={rupiah(s.cpr)} />
                      <Mini label="GMV Iklan" value={rupiah(s.adGmv)} />
                      <Mini label="ROAS Iklan" value={decimal(s.adRoas)} />
                      <Mini label="Klik" value={integer(s.clicks)} />
                    </div>
                  </Card>
                </button>
              ))}
            </div>
          )
        ) : (
          <SkeletonGrid count={2} className="h-40 col-span-2" />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Per Produk</h3>
          {shop !== null && (
            <button
              onClick={() => setShop(null)}
              className="rounded-full bg-orange-500/15 px-2.5 py-0.5 text-xs font-medium text-orange-700 hover:bg-orange-500/25 dark:text-orange-300"
            >
              {shopName} ✕
            </button>
          )}
        </div>
        {data ? <ProductTable key={shop ?? 'all'} items={data.products} showShop={shop === null && data.shops.length > 1} /> : <div className="h-60 animate-pulse rounded-xl border border-border bg-card" />}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">Harian{shopName ? ` · ${shopName}` : ''}</h3>
        {data ? <DailyTable days={data.days} today={today} /> : <div className="h-40 animate-pulse rounded-xl border border-border bg-card" />}
      </section>

      <p className="flex items-start gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-orange-600" />
        <span>
          <b className="font-semibold text-foreground">GMV</b> = harga setelah diskon × qty dari pesanan selain batal / belum dibayar (tanggal
          pesanan dibuat, WIB). <b className="font-semibold text-foreground">Spend</b> = biaya iklan Shopee + pajak (Pengaturan → Pajak Spend
          → Shopee PPN). <b className="font-semibold text-foreground">ROAS</b> = GMV ÷ spend; <b className="font-semibold text-foreground">ROAS Iklan</b>{' '}
          = GMV dari iklan ÷ spend. Biaya iklan yang namanya tidak cocok dengan nama produk tampil sebagai baris sendiri; sisa iklan toko
          masuk &quot;(Iklan Shopee lainnya)&quot;. Profit Shopee belum dihitung.
        </span>
      </p>
    </div>
  )
}

function ShopeeGrandTotal({ t }: { t: ShopeeTotals }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
      <StatCard label="GMV" value={rupiah(t.gmv)} icon={CircleDollarSign} variant="blue" />
      <StatCard label="Spend Iklan" value={rupiah(t.spend)} icon={Megaphone} variant="amber" />
      <StatCard label="ROAS" value={decimal(t.roas)} icon={TrendingUp} variant="purple" />
      <StatCard label="Order" value={integer(t.orders)} icon={ShoppingCart} variant="blue" />
      <StatCard label="CPR" value={rupiah(t.cpr)} icon={Megaphone} variant="amber" />
      <StatCard label="Unit terjual" value={integer(t.units)} icon={Package} variant="green" />
      <StatCard label="ROAS Iklan" hint="GMV iklan ÷ spend" value={decimal(t.adRoas)} icon={Target} variant="purple" />
      <StatCard label="Klik Iklan" hint={t.ctr !== null ? `CTR ${percent(t.ctr)}` : undefined} value={integer(t.clicks)} icon={MousePointerClick} variant="green" />
    </div>
  )
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className="truncate text-sm font-semibold tabular-nums text-foreground" title={value}>
        {value}
      </p>
    </div>
  )
}

type Key = 'product' | 'gmv' | 'orders' | 'units' | 'spend' | 'cpr' | 'roas' | 'adRoas' | 'clicks'
const COLS: Array<{ key: Key; label: string }> = [
  { key: 'product', label: 'Produk' },
  { key: 'gmv', label: 'GMV' },
  { key: 'orders', label: 'Order' },
  { key: 'units', label: 'Unit' },
  { key: 'spend', label: 'Spend' },
  { key: 'cpr', label: 'CPR' },
  { key: 'roas', label: 'ROAS' },
  { key: 'adRoas', label: 'ROAS Iklan' },
  { key: 'clicks', label: 'Klik' },
]

function cell(key: Exclude<Key, 'product'>, t: ShopeeTotals): string {
  switch (key) {
    case 'gmv':
    case 'spend':
    case 'cpr':
      return rupiah(t[key])
    case 'roas':
    case 'adRoas':
      return decimal(t[key])
    default:
      return integer(t[key])
  }
}

const PAGE_SIZES = [10, 25, 50, 100] as const

function ProductTable({ items, showShop }: { items: ProductRow[]; showShop: boolean }) {
  const [sort, setSort] = useState<{ key: Key; dir: 'asc' | 'desc' }>({ key: 'gmv', dir: 'desc' })
  const [pageSize, setPageSize] = useState<number>(10)
  const [page, setPage] = useState(0)
  const sorted = useMemo(() => {
    const m = sort.dir === 'asc' ? 1 : -1
    return [...items].sort((a, b) => {
      if (sort.key === 'product') return a.product.localeCompare(b.product, 'id') * m
      const va = a[sort.key]
      const vb = b[sort.key]
      if (va === null && vb === null) return 0
      if (va === null) return 1
      if (vb === null) return -1
      return (va - vb) * m
    })
  }, [items, sort])
  const summary = useMemo(() => {
    const t: ShopeeTotals = {
      orders: 0, units: 0, gmv: 0, spend: 0, adGmv: 0, adOrders: 0, impressions: 0, clicks: 0,
      roas: null, adRoas: null, cpr: null, ctr: null,
    }
    for (const p of items) {
      t.orders += p.orders
      t.units += p.units
      t.gmv += p.gmv
      t.spend += p.spend
      t.adGmv += p.adGmv
      t.clicks += p.clicks
      t.impressions += p.impressions
    }
    t.roas = t.spend > 0 ? t.gmv / t.spend : null
    t.adRoas = t.spend > 0 ? t.adGmv / t.spend : null
    t.cpr = t.orders > 0 && t.spend > 0 ? t.spend / t.orders : null
    return t
  }, [items])
  const toggle = (key: Key) => {
    setPage(0) // urutan berubah → kembali ke halaman 1
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'product' ? 'asc' : 'desc' }))
  }

  // data berganti (periode / toko) → halaman dipotong ke yang masih ada
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const cur = Math.min(page, pages - 1)
  const shown = sorted.slice(cur * pageSize, cur * pageSize + pageSize)
  const from = sorted.length === 0 ? 0 : cur * pageSize + 1
  const to = Math.min(sorted.length, (cur + 1) * pageSize)

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/60">
              {COLS.map((c) => {
                const active = sort.key === c.key
                const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
                const isNum = c.key !== 'product'
                return (
                  <th
                    key={c.key}
                    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={cn('whitespace-nowrap px-3 py-2.5 text-xs font-semibold text-muted-foreground', isNum ? 'text-right' : 'sticky-col bg-muted text-left')}
                  >
                    <button
                      onClick={() => toggle(c.key)}
                      className={cn('inline-flex items-center gap-1 hover:text-foreground', active && 'text-foreground', isNum && 'flex-row-reverse')}
                    >
                      {c.label}
                      <Icon className={cn('h-3.5 w-3.5', !active && 'opacity-40')} />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr>
                <td colSpan={COLS.length} className="px-3 py-10 text-center text-muted-foreground">
                  Belum ada data di periode ini.
                </td>
              </tr>
            )}
            {shown.map((p) => (
              <tr key={p.key} className="border-b border-border/70 last:border-0">
                <td className="sticky-col max-w-[200px] bg-card px-3 py-2.5 align-top sm:max-w-[320px]">
                  <p className="truncate font-medium text-foreground" title={p.product}>
                    {p.product}
                  </p>
                  {showShop && <p className="truncate text-xs text-muted-foreground">{p.shop_name}</p>}
                </td>
                {COLS.slice(1).map((c) => (
                  <td key={c.key} className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                    {cell(c.key as Exclude<Key, 'product'>, p)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {sorted.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-border bg-muted/60 font-bold">
                <td className="sticky-col bg-muted px-3 py-3 text-foreground">Summary</td>
                {COLS.slice(1).map((c) => (
                  <td key={c.key} className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-foreground">
                    {cell(c.key as Exclude<Key, 'product'>, summary)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {sorted.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-3 py-2.5 text-xs text-muted-foreground">
          <label className="flex items-center gap-1.5">
            Baris per halaman
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(0)
              }}
              className="rounded-md border border-border bg-card px-1.5 py-1 text-xs text-foreground"
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="tabular-nums">
            {from}–{to} dari {sorted.length} produk
          </span>
          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={() => setPage(Math.max(0, cur - 1))}
              disabled={cur === 0}
              aria-label="Halaman sebelumnya"
              className="grid h-8 w-8 place-items-center rounded-md border border-border text-foreground hover:bg-muted disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[4.5rem] text-center tabular-nums">
              {cur + 1} / {pages}
            </span>
            <button
              onClick={() => setPage(Math.min(pages - 1, cur + 1))}
              disabled={cur >= pages - 1}
              aria-label="Halaman berikutnya"
              className="grid h-8 w-8 place-items-center rounded-md border border-border text-foreground hover:bg-muted disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function DailyTable({ days, today }: { days: Array<ShopeeTotals & { date: string }>; today: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/60 text-xs text-muted-foreground">
              <th className="sticky-col bg-muted px-3 py-2.5 text-left font-semibold">Tanggal</th>
              <th className="px-3 py-2.5 text-right font-semibold">GMV</th>
              <th className="px-3 py-2.5 text-right font-semibold">Spend</th>
              <th className="px-3 py-2.5 text-right font-semibold">ROAS</th>
              <th className="px-3 py-2.5 text-right font-semibold">Order</th>
              <th className="px-3 py-2.5 text-right font-semibold">CPR</th>
              <th className="px-3 py-2.5 text-right font-semibold">Klik</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date} className="border-b border-border/70 last:border-0">
                <td className="sticky-col whitespace-nowrap bg-card px-3 py-2 text-foreground">
                  {tanggal(d.date, false)}
                  {d.date === today && <span className="ml-1 text-[11px] text-muted-foreground">(berjalan)</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{rupiah(d.gmv)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{rupiah(d.spend)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{decimal(d.roas)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{integer(d.orders)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{rupiah(d.cpr)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{integer(d.clicks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
