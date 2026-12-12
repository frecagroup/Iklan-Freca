'use client'

// Layout gaya 3D flat (mengikuti OMS Freca) dengan warna Freca Ads: sidebar navy, konten di kanvas abu, kartu putih timbul.
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { LayoutDashboard, Store, TrendingUp, LogOut, ChevronLeft, ChevronRight, ChevronDown, GitCompare, Settings, ShoppingBag, Megaphone, Wallet, Menu, X, CalendarDays } from 'lucide-react'
import { getSupabase } from '@/lib/supabase/client'
import { BRANDS, brandSlug } from '@/lib/metrics'
import { ThemeToggle } from './theme'
import { UpdateStatus, RefreshButton } from './update-status'
import { cn } from '@/lib/cn'
import { useDashboard } from '@/lib/data'
import { tanggalPanjang } from '@/lib/format'

// group = judul kelompok di sidebar; badge = warna kotak ikon judul halaman (gaya 3D flat)
const nav = [
  { href: '/', label: 'Ringkasan', group: 'Analisa', icon: LayoutDashboard, badge: 'from-sky-400 to-blue-600 shadow-blue-500/40', match: (p: string) => p === '/' },
  { href: `/brand/${brandSlug(BRANDS[0])}`, label: 'Detail Brand', group: 'Analisa', icon: Store, badge: 'from-violet-400 to-purple-600 shadow-purple-500/40', match: (p: string) => p.startsWith('/brand') },
  { href: '/tren', label: 'Tren', group: 'Analisa', icon: TrendingUp, badge: 'from-emerald-400 to-teal-600 shadow-emerald-500/40', match: (p: string) => p.startsWith('/tren') },
  { href: '/komparasi', label: 'Komparasi', group: 'Analisa', icon: GitCompare, badge: 'from-indigo-400 to-indigo-600 shadow-indigo-500/40', match: (p: string) => p.startsWith('/komparasi') },
  { href: '/shopee', label: 'Shopee', group: 'Analisa', icon: ShoppingBag, badge: 'from-orange-400 to-red-500 shadow-orange-500/40', match: (p: string) => p.startsWith('/shopee') },
  { href: '/campaign', label: 'Campaign', group: 'Iklan TikTok', icon: Megaphone, badge: 'from-rose-400 to-pink-600 shadow-rose-500/40', match: (p: string) => p.startsWith('/campaign') },
  { href: '/saldo', label: 'Saldo Iklan', group: 'Iklan TikTok', icon: Wallet, badge: 'from-amber-400 to-orange-500 shadow-amber-500/40', match: (p: string) => p.startsWith('/saldo') },
  // editorOnly: hanya tampil bila ads.is_settings_editor() = true
  { href: '/pengaturan', label: 'Pengaturan', group: 'Sistem', icon: Settings, badge: 'from-slate-400 to-slate-600 shadow-slate-500/40', match: (p: string) => p.startsWith('/pengaturan'), editorOnly: true },
]
type NavItem = (typeof nav)[number] & { editorOnly?: boolean }

/** Menu yang boleh dilihat. Selama status editor belum diketahui (null), menu editor disembunyikan supaya tidak berkedip. */
const visibleNav = (isEditor: boolean | null): NavItem[] => (nav as NavItem[]).filter((n) => !n.editorOnly || isEditor === true)

function initialsOf(email?: string | null): string {
  if (!email) return 'F'
  return email.slice(0, 2).toUpperCase()
}

function Sidebar({ mini = false, pathname, items, onNavigate }: { mini?: boolean; pathname: string; items: NavItem[]; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className={cn('flex h-20 flex-shrink-0 items-center border-b border-sidebar-border', mini ? 'justify-center px-2' : 'gap-3 px-5')}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="Freca Ads" className="h-9 w-9 flex-shrink-0 rounded-lg" draggable={false} />
        {!mini && (
          <div className="min-w-0">
            <p className="truncate text-base font-bold leading-tight text-sidebar-foreground">Freca Ads</p>
            <p className="truncate text-xs text-sidebar-foreground/60">Dashboard Iklan</p>
          </div>
        )}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {items.map((n, i) => {
          const Icon = n.icon
          const active = n.match(pathname)
          const newGroup = i === 0 || items[i - 1].group !== n.group
          return (
            <div key={n.href}>
              {newGroup &&
                (mini ? (
                  i > 0 && <div className="mx-3 my-3 border-t border-sidebar-border" />
                ) : (
                  <p className={cn('px-3 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-sidebar-foreground/45', i > 0 ? 'pt-5' : 'pt-1')}>{n.group}</p>
                ))}
              <Link
                href={n.href}
                onClick={onNavigate}
                title={mini ? n.label : undefined}
                className={cn(
                  'mb-1 flex items-center rounded-xl text-sm font-medium transition-all',
                  mini ? 'justify-center px-2 py-3' : 'gap-3 px-3 py-2.5',
                  active
                    ? 'bg-gradient-to-r from-primary to-blue-600 text-white tactile'
                    : 'text-sidebar-foreground/70 hover:bg-white/[0.06] hover:text-sidebar-foreground',
                )}
              >
                <Icon className="h-5 w-5 flex-shrink-0" />
                {!mini && <span className="truncate">{n.label}</span>}
              </Link>
              {!mini && n.href.startsWith('/brand') && (
                <div className="mb-1 ml-6 space-y-0.5 border-l border-sidebar-border pl-3">
                  {BRANDS.map((b) => {
                    const href = `/brand/${brandSlug(b)}`
                    const on = pathname === href
                    return (
                      <Link
                        key={b}
                        href={href}
                        onClick={onNavigate}
                        className={cn(
                          'block rounded-lg px-2.5 py-1.5 text-[13px] transition-colors',
                          on ? 'bg-white/[0.08] font-semibold text-primary' : 'text-sidebar-foreground/60 hover:bg-white/[0.04] hover:text-sidebar-foreground',
                        )}
                      >
                        {b}
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </nav>
      {!mini && (
        <div className="flex-shrink-0 p-3">
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary to-blue-600 p-4 text-white tactile">
            <p className="flex items-center gap-2 text-sm font-bold">
              <Megaphone className="h-4 w-4" /> Campaign harian
            </p>
            <p className="mt-1 text-[11px] leading-snug text-white/85">Buat campaign baru ±00.00 WIB, matikan yang kemarin.</p>
            <Link
              href="/campaign"
              onClick={onNavigate}
              className="mt-3 block rounded-lg bg-white py-2 text-center text-xs font-bold text-blue-700 shadow-sm transition-transform hover:-translate-y-px"
            >
              Buka Campaign
            </Link>
          </div>
          <p className="mt-2 px-1 text-[11px] text-sidebar-foreground/45">Auto-refresh tiap 5 menit</p>
        </div>
      )}
    </div>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const [collapsed, setCollapsed] = useState(false)
  const [userMenu, setUserMenu] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [email, setEmail] = useState<string | null>(null)

  useEffect(() => {
    getSupabase()
      .auth.getUser()
      .then(({ data }) => setEmail(data.user?.email ?? null))
  }, [])

  const out = async () => {
    setUserMenu(false)
    await getSupabase().auth.signOut()
    router.replace('/login')
    router.refresh()
  }

  const { isEditor, today } = useDashboard()
  const items = visibleNav(isEditor)
  const current = nav.find((n) => n.match(pathname)) ?? nav[0]
  const CurrentIcon = current.icon

  return (
    <div className="flex h-dvh overflow-hidden bg-canvas">
      <aside className={cn('relative hidden flex-shrink-0 transition-all duration-300 md:block', collapsed ? 'w-20' : 'w-64')}>
        <Sidebar mini={collapsed} pathname={pathname} items={items} />
        <button
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Lebarkan menu' : 'Ciutkan menu'}
          className="absolute -right-3 top-7 z-30 grid h-6 w-6 place-items-center rounded-full border border-white/10 bg-sidebar text-sidebar-foreground/80 shadow-md transition-colors hover:text-sidebar-foreground"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </aside>

      <div className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden">
        {/* Header HP */}
        <header className="flex flex-shrink-0 items-center gap-2 border-b border-border/60 bg-card/80 px-3 pb-2.5 pt-[calc(0.75rem_+_env(safe-area-inset-top))] backdrop-blur md:hidden">
          <button
            onClick={() => setDrawer(true)}
            aria-label="Buka menu"
            className="grid h-9 w-9 place-items-center rounded-lg text-foreground transition-colors hover:bg-muted"
          >
            <Menu className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logofreca.png" alt="Freca Group" className="h-7" draggable={false} />
          <span className="min-w-0 truncate text-sm font-semibold text-foreground">{current.label}</span>
          <div className="ml-auto flex items-center gap-1">
            <UpdateStatus compact />
            <RefreshButton />
            <ThemeToggle className="grid h-9 w-9 place-items-center text-lg leading-none" />
            <button
              onClick={out}
              aria-label="Keluar"
              className="grid h-9 w-9 place-items-center rounded-full text-foreground transition-colors hover:bg-destructive hover:text-white"
            >
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Header desktop */}
        <header className="hidden h-16 flex-shrink-0 items-center justify-between gap-4 border-b border-border/70 bg-card px-6 md:flex">
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <CalendarDays className="h-4 w-4 text-primary" />
            {tanggalPanjang(today)}
          </p>
          <div className="flex items-center gap-3">
            {/* layar sedang (tablet / HP lipat dibuka): versi ringkas supaya header tidak terpotong */}
            <span className="hidden xl:inline-flex">
              <UpdateStatus />
            </span>
            <span className="inline-flex xl:hidden">
              <UpdateStatus compact />
            </span>
            <span className="hidden xl:inline-flex">
              <RefreshButton withLabel />
            </span>
            <span className="inline-flex xl:hidden">
              <RefreshButton />
            </span>
            <ThemeToggle className="grid h-9 w-9 place-items-center rounded-full text-lg leading-none text-foreground transition-colors hover:bg-muted" />
            <div className="relative">
              <button
                onClick={() => setUserMenu((o) => !o)}
                className="flex items-center gap-2 rounded-full border border-border/60 py-1 pl-1 pr-2 transition-colors hover:bg-muted"
              >
                <span className="grid h-8 w-8 place-items-center rounded-full bg-primary/15 text-sm font-bold text-primary">{initialsOf(email)}</span>
                <span className="hidden max-w-40 truncate text-sm font-medium text-foreground xl:inline">{email ?? 'Akun'}</span>
                <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', userMenu && 'rotate-180')} />
              </button>
              {userMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setUserMenu(false)} />
                  <div className="absolute right-0 top-full z-40 mt-2 w-44 overflow-hidden rounded-lg border border-border bg-card py-1 shadow-lg">
                    <button
                      onClick={out}
                      className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-destructive hover:text-white"
                    >
                      <LogOut className="h-4 w-4" /> Keluar
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto">
          <div className="p-4 pb-[calc(1.5rem_+_env(safe-area-inset-bottom))] md:px-6 md:pb-[calc(2rem_+_env(safe-area-inset-bottom))] md:pt-6">
            <div className="mb-5 hidden items-center gap-3 md:flex">
              <span className={cn('grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br text-white emboss', current.badge)}>
                <CurrentIcon className="h-5 w-5" />
              </span>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">{current.label}</h1>
            </div>
            {children}
          </div>
        </main>

        {/* Menu HP: sidebar yang sama dengan desktop, dibuka dari tombol ☰ */}
        {drawer && (
          <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setDrawer(false)} />
            <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] animate-slide-in pt-[env(safe-area-inset-top)] shadow-2xl">
              <Sidebar pathname={pathname} items={items} onNavigate={() => setDrawer(false)} />
              <button
                onClick={() => setDrawer(false)}
                aria-label="Tutup menu"
                className="absolute right-3 top-[calc(1.5rem_+_env(safe-area-inset-top))] grid h-8 w-8 place-items-center rounded-lg text-sidebar-foreground/70 hover:bg-white/10 hover:text-sidebar-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
