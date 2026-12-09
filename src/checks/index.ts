// The checks every app's preflight runs, and the foundation's own release checks.
export type { CheckResult } from './types';
export { checkFoundationInstall } from './install';
export { checkNothingPersonal } from './personal';
export { checkPublicHistory } from './history';
export { checkFoundationDatabase, checkFoundationIdentity } from './database';
export { appCodeFiles, readText } from './files';
export { checkMigrationSafety } from './migration-safety';
export { FOUNDATION_PROBES, addSnapshotWorld, checkSnapshotCoverage, snapshot, snapshotCoverage, snapshotDiff, type Probe, type SnapshotPeople } from './snapshot';
