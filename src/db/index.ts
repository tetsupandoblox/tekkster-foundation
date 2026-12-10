// The foundation's database half: its runner, its fence, the scratch guard and the connection helper.
export {
  ADOPTED_PUBLIC, fence, FOUNDATION_POLICY, foundationFence, MASTER_OWNED_SCHEMAS, PUBLIC_WRAPPERS, SYSTEM_SCHEMAS, readBeforeTheGate, type MigrationPolicy,
} from './fence';
export { applyFoundationMigrations, newerVersion } from './migrate';
export { appMigrateCli, applyAppMigrations } from './app-migrate';
export { applyFoundationAsDeploy, chooseFoundationLogin, ledgerFingerprintState, type LedgerState, type LoginChoice } from './foundation-run';
export { deployAddressProblem, fingerprintProblems, planMigrations, sha256Of, type MigrationPlan } from './run';
// SUNSET(leaving-supabase): the CA file export is Supabase's pinned root certificate (register entry 2).
export { connectFromEnv, connectTo, describeDbError, envValue, FOUNDATION_DIR, SUPABASE_CA_FILE } from './connect';
export { addMadeUpSignIn, liveTargetProblem, looksLive, openScratch, projectRefOf, scratchProjectProblem, type ScratchFacts } from './scratch';
export {
  deployAddress, fingerprintRows, handoverSql, loginPasswordSql, onSupabaseProblem, OWNERS, pairSql, passwordSql, runAsOneTransaction, setupSql, splitSql, undoSql, type Owner, type OwnershipMap,
} from './roles';
export { OWNERSHIP } from '../../db/roles/ownership';
