// The Log tab: every change you may read, newest first. The footer (chain check) is the platform owner's alone.
import { OstiarchError, appRoles, apps, log, logCheck, myAccount } from "@/lib/ostiarch";
import { LOG_DEFAULT_CAP, chainFooter, labelsByApp, toLogLines } from "@/lib/log";
import LogTable from "@/components/LogTable";

export const metadata = { title: "Log - Ostiarch" };
export const dynamic = "force-dynamic";

export default async function LogPage() {
  try {
    const [raw, check] = await Promise.all([log(), logCheck()]);
    const footer = chainFooter(check);
    // Role labels come from each app's roles list. A person who may read an app's log but not its roles gets a refusal
    // for that app; its roles then show their keys (or a label learned from a new_role line in the log).
    const logApps = [...new Set(raw.map((r) => r.app).filter((a): a is string => !!a))];
    const [lists, managed, mine] = await Promise.all([
      Promise.all(logApps.map(async (a) => [a, await appRoles(a).catch(() => [])] as const)).then(Object.fromEntries),
      apps().catch(() => []),
      myAccount().catch(() => null),
    ]);
    // App names for the 0.8.1 sentences ("left Palimpath"): the apps you manage and the apps you are in. Either list may
    // fail; an app named in neither is named by its id.
    const appNames: Record<string, string> = {};
    for (const a of [...(mine?.apps ?? []), ...managed]) appNames[a.id] = a.name;
    return (
      <main className="wide">
        <h1>Log</h1>
        {raw.length >= LOG_DEFAULT_CAP && <p className="muted">Showing the newest {LOG_DEFAULT_CAP}.</p>}
        <LogTable lines={toLogLines(raw, labelsByApp(lists), appNames)} />
        {footer && <p className={check && !check.ok ? "error" : "muted"} role={check && !check.ok ? "alert" : "status"}>{footer}</p>}
      </main>
    );
  } catch (e) {
    return <main><h1>Log</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load the log."}</p></main>;
  }
}
