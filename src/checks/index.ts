// The checks every app's preflight runs, and the foundation's own release checks.
export type { CheckResult } from './types';
export { checkFoundationInstall } from './install';
export { checkNothingPersonal } from './personal';
export { checkPublicHistory } from './history';
export { appCodeLines, asRole, checkFoundationDatabase, checkFoundationIdentity } from './database';
export { appCodeFiles, readText } from './files';
export { checkMigrationSafety, handoverStage, PUBLIC_OBJECTS_SQL, unmappedMasterObjects, type HandoverStage, type PublicObject } from './migration-safety';
export { extensionDifferences, extensionsAdvice, extensionsLine, readExtensions, RECORDED_EXTENSIONS, type Extension, type RecordedExtensions } from './extensions';
export { checkSunsetRegister, checkSupabaseSweep } from './sunset';
export { FOUNDATION_PROBES, WORLD_RULE, addSnapshotWorld, answerCounts, answerKind, checkSnapshotCoverage, snapshot, snapshotCoverage, snapshotDiff, SUBSTANCE_ANCHORS, substanceFailures, type AnswerKind, type Probe, type SnapshotPeople } from './snapshot';
export { checkDeclaration } from './declaration';
export { checkAuthStaysInFoundation } from './auth-boundary';
export { checkAccessIntegrity } from './access-integrity';
export { BUILTINS_THAT_RUN_TEXT, INVOKER_CODE_SQL, invokerCodeParams, invokerCodeReachable, refuseIfInvokerCodeReachable } from './invoker-code';
