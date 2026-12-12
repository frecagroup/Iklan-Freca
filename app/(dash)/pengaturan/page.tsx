'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Info, Package, Percent, Store } from 'lucide-react'
import { PillTabs } from '@/components/form'
import { HppTab } from '@/components/settings/hpp-tab'
import { TaxTab } from '@/components/settings/tax-tab'
import { ShopeeTab } from '@/components/settings/shopee-tab'
import { useToast } from '@/components/toast'
import { useDashboard } from '@/lib/data'

/**
 * Pengaturan hanya untuk editor (ads.is_settings_editor() = true, yaitu email di ads.settings_editors).
 * User view-only (atau bila cek gagal) langsung diarahkan ke Ringkasan.
 * Database tetap menolak semua tulis dari non-editor — ini lapisan tampilan.
 */
type Tab = 'hpp' | 'pajak' | 'shopee'

export default function PengaturanPage() {
  const { isEditor, editorError } = useDashboard()
  const router = useRouter()
  const toast = useToast()
  // tab awal dari ?tab= (dipakai saat kembali dari otorisasi Shopee). Aman untuk hydration: sebelum
  // status editor diketahui yang dirender hanya skeleton, tidak bergantung pada tab.
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === 'undefined') return 'hpp'
    const t = new URLSearchParams(window.location.search).get('tab')
    return t === 'pajak' || t === 'shopee' ? t : 'hpp'
  })
  const redirected = useRef(false)
  const shopeeNotice = useRef(false)

  // ?tab=shopee&shopee=ok|error&msg=... — hasil kembali dari otorisasi Shopee (/api/shopee/callback)
  useEffect(() => {
    if (isEditor !== true || shopeeNotice.current) return
    shopeeNotice.current = true
    const q = new URLSearchParams(window.location.search)
    const result = q.get('shopee')
    if (result) {
      toast.show(q.get('msg') || (result === 'ok' ? 'Toko Shopee terhubung' : 'Gagal menghubungkan toko Shopee'), result === 'ok' ? 'ok' : 'bad')
    }
    if (q.size > 0) window.history.replaceState(null, '', '/pengaturan')
  }, [isEditor, toast])

  useEffect(() => {
    if (isEditor !== false || redirected.current) return
    redirected.current = true
    toast.show('Halaman Pengaturan hanya untuk admin', 'bad')
    if (editorError) toast.show(editorError, 'bad')
    router.replace('/')
  }, [isEditor, editorError, router, toast])

  if (isEditor !== true) {
    // belum diketahui / sedang dialihkan: jangan tampilkan isi HPP & Pajak
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-12 w-60 animate-pulse rounded-xl border border-border/70 bg-card" />
        <div className="h-12 animate-pulse rounded-lg border border-border bg-card" />
        <div className="h-72 animate-pulse rounded-xl border border-border/70 bg-card" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PillTabs
        value={tab}
        onChange={setTab}
        items={[
          ['hpp', <><Package className="h-4 w-4" /> HPP</>],
          ['pajak', <><Percent className="h-4 w-4" /> Pajak Spend</>],
          ['shopee', <><Store className="h-4 w-4" /> Shopee</>],
        ]}
      />

      {tab !== 'shopee' && (
      <p className="flex items-start gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
        <span>
          Perubahan <b className="font-semibold text-foreground">berlaku mulai tanggal yang dipilih</b> dan tidak mengubah profit hari-hari
          sebelumnya. Profit hari ini dihitung ulang otomatis pada sinkron VPS berikutnya (≤15 menit).
        </span>
      </p>
      )}

      {tab === 'hpp' ? <HppTab /> : tab === 'pajak' ? <TaxTab /> : <ShopeeTab />}
    </div>
  )
}
