// Which tabs the header shows (0.8.0), always in this order:
//   Apps (/) for everyone: the launch pad, one card per app you can open.
//   People & Roles (/people) and App settings (/settings) only for someone who manages at least one app (ostiarch_apps gave a row).
//   Log (/log) only for someone who can read at least one line (ostiarch_log(1) gave a row), so a custom role holding only
//   read_log still gets its Log.
//   My account (/account) for everyone.
// So a member sees "Apps, My account" and a manager "Apps, People & Roles, App settings, Log, My account".
// Hiding a tab hides nothing the database would show: each page still asks for itself.
export type Tab = { href: string; label: string };

export function visibleTabs(p: { managesAnApp: boolean; readsALogLine: boolean }): Tab[] {
  return [
    { href: '/', label: 'Apps' },
    ...(p.managesAnApp ? [{ href: '/people', label: 'People & Roles' }, { href: '/settings', label: 'App settings' }] : []),
    ...(p.readsALogLine ? [{ href: '/log', label: 'Log' }] : []),
    { href: '/account', label: 'My account' },
  ];
}

// Which tab is the current one: the tab whose path is exactly this path. Null when none is.
export function currentTab(tabs: Tab[], path: string): string | null {
  return tabs.find((t) => t.href === path)?.href ?? null;
}
