// The shape every preflight check returns, in every app: a name, pass/fail, and one line per item,
// each starting ✅ or ❌.
export type CheckResult = { name: string; ok: boolean; lines: string[] };

// Collects ✅/❌ lines; a check passes only when every line is ✅.
export function lineCollector() {
  const lines: string[] = [];
  return {
    lines,
    expect(label: string, ok: boolean) {
      lines.push(`${ok ? '✅' : '❌'} ${label}`);
    },
    result(name: string): CheckResult {
      return { name, ok: lines.length > 0 && lines.every((l) => l.startsWith('✅')), lines };
    },
  };
}
