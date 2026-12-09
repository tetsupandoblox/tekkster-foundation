// The Supabase sweep's pattern list (see checkSupabaseSweep in sunset.ts). Patterns only, nothing else lives here,
// so this one file can be exempt from the sweep without exempting the code that does the sweeping.
// Word boundaries (or look-behinds) and case-insensitive, so "anonymous", "authenticate()", "authenticated_at",
// "author.x", "oauth.x" and "myauth.x" do not hit.
export const SWEEP_PATTERNS: { name: string; re: RegExp }[] = [
  // The schema in any spelling: auth.users, "auth"."users", "auth".users, auth . users, AUTH . "identities".
  { name: 'auth. (schema reference)', re: /(?<![a-z0-9_])(?:"auth"\s*\.\s*"?[a-z_]|auth\s+\.\s*"?[a-z_]|auth\.["a-z_])/i },
  { name: 'authenticated', re: /\bauthenticated\b/i },
  { name: 'anon', re: /\banon\b/i },
  { name: 'service_role', re: /\bservice_role\b/i },
  { name: 'request.jwt.claims', re: /\brequest\.jwt\.claims?\b/i },
  { name: 'supabase_auth_admin', re: /\bsupabase_auth_admin\b/i },
  { name: 'hook_before_user_created', re: /\bhook_before_user_created\b/i },
  // The pooler's login naming as it appears in code: `${role}.${suffix}`, <role>.<project-ref>, postgres.<ref>.
  { name: 'pooler <role>.<project> naming', re: /\$\{role\}\.\$\{|<role>\.<project|\bpostgres\.<(?:ref|project)/i },
  // Supabase hostnames (direct and pooler): supabase.co, supabase.com, pooler.supabase.com.
  { name: 'supabase host', re: /(?<![a-z0-9_])supabase\.(?:com?)(?![a-z0-9_])/i },
  { name: 'supabase-ca.crt', re: /\bsupabase-ca\.crt\b/i },
];
