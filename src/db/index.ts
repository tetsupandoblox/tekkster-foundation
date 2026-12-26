// The foundation's database half: its runners, its fence, the scratch guard, the connection helper, the db:roles
// builders, the ownership map and its table reader, the bridges and the verified handover.
export {
  ADOPTED_PUBLIC, DOORWAYS_0007, DOORWAYS_0008, DOORWAYS_0009, DOORWAYS_0011, fence, FOUNDATION_POLICY, foundationFence, MASTER_OWNED_SCHEMAS, PUBLIC_WRAPPERS, SYSTEM_SCHEMAS, readBeforeTheGate, type MigrationPolicy, type PolicyContext,
} from './fence';
export { applyFoundationMigrations, newerVersion } from './migrate';
export { appMigrateCli, applyAppMigrations } from './app-migrate';
export { applyFoundationAsDeploy, chooseFoundationLogin, ledgerFingerprintState, type LedgerState, type LoginChoice } from './foundation-run';
export { deployAddressProblem, fingerprintProblems, planMigrations, sha256Of, type MigrationPlan } from './run';
// SUNSET(leaving-supabase): the CA file export is Supabase's pinned root certificate (register entry 2).
export { connectFromEnv, connectTo, describeDbError, envValue, FOUNDATION_DIR, SUPABASE_CA_FILE } from './connect';
export { claimsFor, COUNTED_PROVIDERS } from './claims';
export { addMadeUpSignIn, liveTargetProblem, looksLive, openScratch, projectRefOf, scratchProjectProblem, type ScratchFacts } from './scratch';
export {
  appOwnerOfPackage, APP_HOMES, CLOSING_SQL, deployAddress, fingerprintFolderProblem, fingerprintRows, gitDriftProblem, HANDOVER_PRECONDITION, handoverSql, LIVE_LOCK_TIMEOUT, loginPasswordSql, ROLES_ISOLATION, onSupabaseProblem, OWNERS, ownersOf, pairSql, passwordSql, runAsOneTransaction, setupSql, splitSql, STANDARD_FUNCTIONS, undoSql, type Owner, type OwnershipMap,
} from './roles';
export { OWNERSHIP } from '../../db/roles/ownership';
export { appsTableState, loadOwnership, ownershipFromRows, seedDrift, type AppRow } from './ownership-source';
export { appOwners, APP_OWNERS, bridgeStages, standardBridges, type Bridge } from './bridges';
export { FOUNDATION_SUITE, requiredSuiteOwners, suitesProblem, verifyHandover, type HandoverSuite, type SnapshotFn, type SuiteTiming, type VerifyOptions } from './verified-handover';
