// Comparing foundation versions (MAJOR.MINOR.PATCH, optionally -PRERELEASE). Pure: no database, no pg, so the
// checks can use it without loading the database half.
//   "0.10.1" > "0.9.3"            parts compared as numbers
//   "0.3.0" > "0.3.0-rc.1"        a release comes after its own pre-releases
//   "0.3.0-rc.10" > "0.3.0-rc.9"  pre-release parts compared as numbers when both are numbers
function parse(v: string) {
  const [core, pre] = v.replace(/\+.*$/, '').split(/-(.*)/, 2);
  return { core: core.split('.').map((x) => Number(x) || 0), pre: pre ? pre.split('.') : [] };
}

// Is a newer than b?
export function newerVersion(a: string, b: string): boolean {
  const pa = parse(a), pb = parse(b);
  for (let i = 0; i < 3; i++) if ((pa.core[i] ?? 0) !== (pb.core[i] ?? 0)) return (pa.core[i] ?? 0) > (pb.core[i] ?? 0);
  if (!pa.pre.length || !pb.pre.length) return !pa.pre.length && pb.pre.length > 0;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i], y = pb.pre[i];
    if (x === undefined) return false;
    if (y === undefined) return true;
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) > Number(y);
    if (nx !== ny) return !nx; // text sorts after numbers
    return x > y;
  }
  return false;
}
