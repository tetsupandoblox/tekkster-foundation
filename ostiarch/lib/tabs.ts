// Which tabs the header shows (final review I2; design §5.7: a plain member sees only their own My account).
// Grid and Apps only for someone who manages at least one app (ostiarch_apps gave a row). Log only for someone who can
// read at least one line (ostiarch_log(1) gave a row), so a custom role holding only read_log still gets its Log.
// My account is always there. Hiding a tab hides nothing the database would show: each page still asks for itself.
export type Tab = { href: string; label: string };

export function visibleTabs(p: { managesAnApp: boolean; readsALogLine: boolean }): Tab[] {
  return [
    ...(p.managesAnApp ? [{ href: '/', label: 'Grid' }, { href: '/apps', label: 'Apps' }] : []),
    ...(p.readsALogLine ? [{ href: '/log', label: 'Log' }] : []),
    { href: '/account', label: 'My account' },
  ];
}
