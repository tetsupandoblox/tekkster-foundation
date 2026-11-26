// The foundation's database half: its runner, its fence, the scratch guard and the connection helper.
export { foundationFence, PUBLIC_WRAPPERS } from './fence';
export { applyFoundationMigrations, newerVersion } from './migrate';
export { connectFromEnv, connectTo, describeDbError, envValue, FOUNDATION_DIR, SUPABASE_CA_FILE } from './connect';
export { addMadeUpSignIn, liveTargetProblem, looksLive, openScratch, projectRefOf, type ScratchFacts } from './scratch';
