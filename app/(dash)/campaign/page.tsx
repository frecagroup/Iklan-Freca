'use client'

import { useState } from 'react'
import { History as HistoryIcon, ListChecks, Megaphone } from 'lucide-react'
import { BrandTabs } from '@/components/brand-tabs'
import { PeriodFilter } from '@/components/period-filter'
import { PillTabs } from '@/components/form'
import { CampaignList } from '@/components/campaign/campaign-list'
import { Rules } from '@/components/campaign/rules'
import { History } from '@/components/campaign/history'
import { useQuery } from '@/lib/data'
import { fetchIsCreativeEditor } from '@/lib/creative'
import { BRANDS } from '@/lib/metrics'

/**
 * Campaign TikTok Shop (GMV Max) per brand: daftar campaign langsung dari TikTok, buat campaign (isian seperti
 * Seller Center), on/off, ubah budget/ROI, aturan otomatis terjadwal, dan riwayat. Hanya TikTok Shop.
 * Aksi hanya untuk editor (ads.is_creative_editor()); user lain hanya melihat.
 */
type Tab = 'campaign' | 'aturan' | 'riwayat'

export default function CampaignPage() {
  const [brand, setBrand] = useState<string>(BRANDS[0])
  const [tab, setTab] = useState<Tab>('campaign')
  const ed = useQuery('creative-editor', fetchIsCreativeEditor)
  const canEdit = ed.data === true

  return (
    <div className="space-y-4">
      <BrandTabs active={brand} onSelect={(b) => b && setBrand(b)} />
      <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <PillTabs
        value={tab}
        onChange={setTab}
        items={[
          ['campaign', <><Megaphone className="h-4 w-4" /> Campaign</>],
          ['aturan', <><ListChecks className="h-4 w-4" /> Aturan otomatis</>],
          ['riwayat', <><HistoryIcon className="h-4 w-4" /> Riwayat</>],
        ]}
      />
      </div>
      {!canEdit && ed.data === false && (
        <p className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">Mode lihat saja — membuat & mengubah campaign hanya untuk admin iklan.</p>
      )}
      {tab === 'campaign' && (
        <>
          <PeriodFilter />
          <p className="text-xs text-muted-foreground">
            Metrik di kartu = laporan TikTok khusus campaign itu (spend, GMV, pesanan); Profit* = estimasi dari margin produk. Ketuk kartu untuk melihat produk & video (angka produk = gabungan semua campaign).
          </p>
        </>
      )}
      {tab === 'campaign' ? (
        <CampaignList key={brand} brand={brand} canEdit={canEdit} />
      ) : tab === 'aturan' ? (
        <Rules key={brand} brand={brand} canEdit={canEdit} />
      ) : (
        <History key={brand} brand={brand} />
      )}
    </div>
  )
}
