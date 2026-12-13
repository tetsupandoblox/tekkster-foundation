// Which tabs the header shows (final review I2; design §5.7: a plain member sees only Your apps and My account).
// Grid and Apps only for someone who manages at least one app (ostiarch_apps gave a row). Log only for someone who can
// read at least one line (ostiarch_log(1) gave a row), so a custom role holding only read_log still gets its Log.
// "Your apps" (0.7.1) is there for everyone: one click to the list of apps you can open. It always sits just before
// My account, so a member sees "Your apps, My account" and a manager "Grid, Apps, Log, Your apps, My account".
// My account is always there. Hiding a tab hides nothing the database would show: each page still asks for itself.
export type Tab = { href: string; label: string };

export function visibleTabs(p: { managesAnApp: boolean; readsALogLine: boolean }): Tab[] {
  return [
    ...(p.managesAnApp ? [{ href: '/', label: 'Grid' }, { href: '/apps', label: 'Apps' }] : []),
    ...(p.readsALogLine ? [{ href: '/log', label: 'Log' }] : []),
    { href: '/account#your-apps', label: 'Your apps' },
    { href: '/account', label: 'My account' },
  ];
}

// Which tab is the current one (review M5): the tab whose path and #part both match; else the one whose path matches
// with no #part (so /account alone, or /account#elsewhere, is My account). Null when none does.
export function currentTab(tabs: Tab[], path: string, hash: string): string | null {
  const split = (href: string) => { const i = href.indexOf('#'); return i < 0 ? [href, ''] : [href.slice(0, i), href.slice(i)]; };
  const exact = tabs.find((t) => { const [p, h] = split(t.href); return p === path && h !== '' && h === hash; });
  if (exact) return exact.href;
  return tabs.find((t) => { const [p, h] = split(t.href); return p === path && h === ''; })?.href ?? null;
}
