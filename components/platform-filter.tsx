'use client'

// Pilihan platform: Semua / TikTok / Shopee — dipakai bersama di Ringkasan, Detail Brand, dan Tren (disimpan per tab)
import { PLATFORM_OPTIONS, useDashboard } from '@/lib/data'
import type { Platform } from '@/lib/metrics'
import { cn } from '@/lib/cn'

export const PLATFORM_DOT: Record<Platform, string> = { tiktok: 'bg-foreground', shopee: 'bg-orange-500' }

export function PlatformFilter({ className }: { className?: string }) {
  const { platform, setPlatform } = useDashboard()
  return (
    <div role="radiogroup" aria-label="Platform" className={cn('inline-flex rounded-lg bg-muted p-0.5', className)}>
      {PLATFORM_OPTIONS.map(([k, label]) => {
        const active = platform === k
        return (
          <button
            key={k}
            role="radio"
            aria-checked={active}
            onClick={() => setPlatform(k)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {k !== 'all' && <span className={cn('h-2 w-2 rounded-full', PLATFORM_DOT[k])} />}
            {label}
          </button>
        )
      })}
    </div>
  )
}

/** Badge kecil nama platform (dipakai di tabel saat menampilkan Semua) */
export function PlatformBadge({ platform }: { platform: Platform }) {
  return (
    <span
      className={cn(
        'inline-flex flex-shrink-0 items-center gap-1 rounded px-1.5 py-px text-[10px] font-semibold',
        platform === 'shopee' ? 'bg-orange-500/15 text-orange-600' : 'bg-muted text-muted-foreground',
      )}
    >
      {platform === 'shopee' ? 'Shopee' : 'TikTok'}
    </span>
  )
}
