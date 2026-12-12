'use client'

// Layout mengikuti web Absensi Freca: sidebar navy di desktop, header + tab bawah di HP.
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { LayoutDashboard, Store, TrendingUp, LogOut, ChevronLeft, ChevronRight, ChevronDown, GitCompare, Settings, ShoppingBag, Megaphone, Wallet, Menu, X } from 'lucide-react'
import { getSupabase } from '@/lib/supabase/client'
import { BRANDS, brandSlug } from '@/lib/metrics'
import { ThemeToggle } from './theme'
import { UpdateStatus, RefreshButton } from './update-status'
import { cn } from '@/lib/cn'
import { useDashboard } from '@/lib/data'

// short = label di tab bawah HP
const nav = [
  { href: '/', label: 'Ringkasan', short: 'Ringkasan', icon: LayoutDashboard, match: (p: string) => p === '/' },
  { href: `/brand/${brandSlug(BRANDS[0])}`, label: 'Detail Brand', short: 'Brand', icon: Store, match: (p: string) => p.startsWith('/brand') },
  { href: '/tren', label: 'Tren', short: 'Tren', icon: TrendingUp, match: (p: string) => p.startsWith('/tren') },
  { href: '/komparasi', label: 'Komparasi', short: 'Banding', icon: GitCompare, match: (p: string) => p.startsWith('/komparasi') },
  { href: '/shopee', label: 'Shopee', short: 'Shopee', icon: ShoppingBag, match: (p: string) => p.startsWith('/shopee') },
  { href: '/campaign', label: 'Campaign', short: 'Campaign', icon: Megaphone, match: (p: string) => p.startsWith('/campaign') },
  { href: '/saldo', label: 'Saldo Iklan', short: 'Saldo', icon: Wallet, match: (p: string) => p.startsWith('/saldo') },
  // editorOnly: hanya tampil bila ads.is_settings_editor() = true
  { href: '/pengaturan', label: 'Pengaturan', short: 'Setting', icon: Settings, match: (p: string) => p.startsWith('/pengaturan'), editorOnly: true },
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

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {items.map((n) => {
          const Icon = n.icon
          const active = n.match(pathname)
          return (
            <div key={n.href}>
              <Link
                href={n.href}
                onClick={onNavigate}
                title={mini ? n.label : undefined}
                className={cn(
                  'flex items-center rounded-lg border-l-4 text-sm font-medium transition-colors',
                  mini ? 'justify-center px-2 py-3' : 'gap-3 px-3 py-3',
                  active
                    ? 'border-primary bg-primary/15 text-primary'
                    : 'border-transparent text-sidebar-foreground/70 hover:bg-white/5 hover:text-sidebar-foreground',
                )}
              >
                <Icon className="h-5 w-5 flex-shrink-0" />
                {!mini && <span className="truncate">{n.label}</span>}
              </Link>
              {!mini && n.href.startsWith('/brand') && (
                <div className="ml-6 mt-1 space-y-0.5 border-l border-sidebar-border pl-3">
                  {BRANDS.map((b) => {
                    const href = `/brand/${brandSlug(b)}`
                    const on = pathname === href
                    return (
                      <Link
                        key={b}
                        href={href}
                        onClick={onNavigate}
                        className={cn(
                          'block rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                          on ? 'font-semibold text-primary' : 'text-sidebar-foreground/60 hover:text-sidebar-foreground',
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
        <div className="border-t border-sidebar-border px-5 py-3 text-[11px] text-sidebar-foreground/50">Auto-refresh tiap 5 menit</div>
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

  const { isEditor } = useDashboard()
  const items = visibleNav(isEditor)
  const current = nav.find((n) => n.match(pathname)) ?? nav[0]

  return (
    <div className="flex h-dvh overflow-hidden bg-muted/40">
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
        <header className="hidden h-16 flex-shrink-0 items-center justify-between gap-4 border-b border-border bg-card px-8 md:flex">
          <h1 className="text-lg font-bold text-foreground">{current.label}</h1>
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
          <div className="mx-auto max-w-7xl p-4 pb-[calc(1.5rem_+_env(safe-area-inset-bottom))] md:p-8 md:pb-[calc(2rem_+_env(safe-area-inset-bottom))]">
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
