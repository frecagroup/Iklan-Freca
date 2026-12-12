'use client'

import { CheckCircle2, FlaskConical, XCircle } from 'lucide-react'
import { useQuery } from '@/lib/data'
import { todayWIB } from '@/lib/format'
import { cn } from '@/lib/cn'
import { updateTimeLabel } from '@/components/update-status'
import { fetchLog } from '@/lib/tiktok/campaign'

const ACTION: Record<string, string> = {
  create: 'Buat',
  enable: 'Nyalakan',
  disable: 'Matikan',
  update: 'Ubah',
  'rule-skip': 'Terlewat',
}

export function History({ brand }: { brand: string }) {
  const q = useQuery(`camp-log|${brand}`, () => fetchLog(brand, 150), { keepPrevious: true })
  const rows = q.data ?? []
  if (q.error) return <p className="text-sm text-destructive">{q.error}</p>
  if (q.loading && !q.data) return <div className="h-40 animate-pulse rounded-xl border border-border/70 bg-card" />
  if (!rows.length) return <div className="rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">Belum ada riwayat untuk {brand}.</div>
  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
      {rows.map((r) => (
        <div key={r.id} className="flex items-start gap-3 border-b border-border/70 px-3.5 py-2.5 last:border-0">
          {r.dry_run ? (
            <FlaskConical className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
          ) : r.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-success" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-destructive" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm text-foreground">
              <b>{ACTION[r.action] ?? r.action}</b> {r.campaign_name ?? r.campaign_id ?? ''}
              {r.dry_run && <span className="text-muted-foreground"> (uji coba)</span>}
            </p>
            <p className={cn('text-xs', r.ok ? 'text-muted-foreground' : 'text-destructive')}>
              {updateTimeLabel(r.at, todayWIB())} · {r.source === 'aturan' ? 'aturan otomatis' : r.user_email ?? 'web'}
              {r.message && r.message !== 'OK' ? ` · ${r.message}` : ''}
            </p>
          </div>
        </div>
      ))}
    </div>
  )
}
