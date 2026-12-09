// The gate's helpers, for each app's proxy.ts (moved here from the apps' proxy.ts, foundation 0.1).
// The app keeps its own DECISIONS (which paths are public, the workshop page, the admin rule). The
// foundation gives it the session, and redirects/rewrites that carry refreshed sign-in cookies.
// A convenience, not the lock: pages and actions re-check, and the database's row rules are the real lock.
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { sharedCookieOptions } from './cookie';

type CookieToSet = { name: string; value: string; options?: CookieOptions };

// A path is public if it IS a listed path or sits below one ("/login" covers "/login/x", never "/loginx").
export function isPublicPath(path: string, publicPaths: readonly string[]): boolean {
  return publicPaths.some((p) => path === p || path.startsWith(p + '/'));
}

// Keeps the browser's and the server's copy of the session in step. When the sign-in library refreshes the
// session it calls setAll: the new cookies go on the request AND on whatever response the gate returns.
// Responses that set sign-in cookies must never be cached by a CDN, or one person's session could be
// served to another, so the library's no-cache headers ride along too.
export function createCookieBridge(request: NextRequest) {
  let response = NextResponse.next({ request });
  let cacheHeaders: Record<string, string> = {};

  // Carry any refreshed cookies and no-cache headers onto another response.
  function carry(r: NextResponse): NextResponse {
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    Object.entries(cacheHeaders).forEach(([k, v]) => r.headers.set(k, v));
    return r;
  }

  return {
    getAll() {
      return request.cookies.getAll();
    },
    setAll(cookiesToSet: CookieToSet[], headers?: Record<string, string>) {
      cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
      response = NextResponse.next({ request });
      cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      cacheHeaders = headers ?? {};
      Object.entries(cacheHeaders).forEach(([k, v]) => response.headers.set(k, v));
    },
    // Let the request through, with any refreshed cookies.
    next(): NextResponse {
      return response;
    },
    // Send the visitor elsewhere (query string dropped).
    redirect(to: string): NextResponse {
      const url = request.nextUrl.clone();
      url.pathname = to;
      url.search = '';
      return carry(NextResponse.redirect(url));
    },
    // Show another page at the same address (the address bar doesn't change).
    rewrite(to: string): NextResponse {
      const url = request.nextUrl.clone();
      url.pathname = to;
      return carry(NextResponse.rewrite(url, { request }));
    },
  };
}

// A fresh sign-in-aware client for this one request (never shared), wired to the cookie bridge.
// ⚠️ The caller must call memberFor(supabase) NEXT. Nothing may run between creating the client and
// getClaims (inside memberFor): that call refreshes the session, and skipping it logs people out at random.
// SUNSET(leaving-supabase): one door: the request-time Supabase client (register entry 1).
export function proxySession(request: NextRequest) {
  const bridge = createCookieBridge(request);
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      // One sign-in for every tekkster.works app (tekkster-foundation/cookie).
      cookieOptions: sharedCookieOptions(request.headers.get('host')),
      cookies: { getAll: bridge.getAll, setAll: bridge.setAll },
    },
  );
  return { supabase, next: bridge.next, redirect: bridge.redirect, rewrite: bridge.rewrite };
}
