import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic route protection: send visitors without a (non-expired) session cookie to /login
 * before any protected page renders. The cookie's signature and revocation are checked by the API
 * on every request, so this only decides where to route, it is not the security boundary.
 */
const COOKIE = "klipin_session";

function expiry(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json.exp === "number" ? json.exp : null;
  } catch {
    return null;
  }
}

export function proxy(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value;
  const exp = token ? expiry(token) : null;
  if (exp && exp * 1000 > Date.now()) return NextResponse.next();

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
  const res = NextResponse.redirect(url);
  if (token) res.cookies.delete(COOKIE);
  return res;
}

export const config = {
  matcher: ["/w/:path*", "/verify-pending"],
};
