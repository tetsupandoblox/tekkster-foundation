// The checks every app's preflight runs, and the foundation's own release checks.
export type { CheckResult } from './types';
export { checkFoundationInstall } from './install';
export { checkNothingPersonal } from './personal';
export { checkPublicHistory } from './history';
export { asRole, checkFoundationDatabase, checkFoundationIdentity } from './database';
export { appCodeFiles, readText } from './files';
export { checkMigrationSafety, handoverStage, type HandoverStage } from './migration-safety';
export { extensionDifferences, extensionsLine, readExtensions, RECORDED_EXTENSIONS, type Extension, type RecordedExtensions } from './extensions';
export { checkSunsetRegister, checkSupabaseSweep } from './sunset';
export { FOUNDATION_PROBES, addSnapshotWorld, answerCounts, answerKind, checkSnapshotCoverage, snapshot, snapshotCoverage, snapshotDiff, SUBSTANCE_ANCHORS, substanceFailures, type AnswerKind, type Probe, type SnapshotPeople } from './snapshot';
