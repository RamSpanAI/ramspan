import { SESSION_COOKIE } from "@/lib/portal-api";
import { NextResponse, type NextRequest } from "next/server";

/** The API said this browser's session is over (or the account is on hold): forget the cookie and ask the
 *  client to sign in, then bring them back to where they were. */
export function GET(req: NextRequest) {
  const next = req.nextUrl.searchParams.get("next") ?? "/portal";
  const safe = next.startsWith("/portal") && !next.startsWith("//") ? next : "/portal";
  const reason = req.nextUrl.searchParams.get("reason") === "paused" ? "paused" : "ended";
  // a relative Location keeps the address the visitor used, whatever host the server sees
  const res = new NextResponse(null, {
    status: 303,
    headers: { location: `/portal/signin?next=${encodeURIComponent(safe)}&${reason}=1`, "cache-control": "no-store" },
  });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
