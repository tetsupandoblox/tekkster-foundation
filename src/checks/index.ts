// The checks every app's preflight runs, and the foundation's own release checks.
export type { CheckResult } from './types.ts';
export { checkFoundationInstall } from './install.ts';
export { checkNothingPersonal } from './personal.ts';
