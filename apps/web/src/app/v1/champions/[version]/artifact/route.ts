import { API_ORIGIN } from "@/lib/api";

export const dynamic = "force-dynamic";

const PASS = ["content-type", "content-disposition", "etag", "last-modified", "cache-control", "x-content-sha256"];

/**
 * The champion's patch, served from ramspan.com so the Dockerfile in the client portal can ADD it. Streams
 * GET /v1/champions/{version}/artifact from the API with the site's proxy key: same status, same type,
 * and only successful answers are cached.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  if (!/^\d{1,9}$/.test(version)) {
    return Response.json(
      { error: { code: "not_found", message: "Champion versions are whole numbers." } },
      { status: 404, headers: { "cache-control": "no-store" } },
    );
  }
  const headers: Record<string, string> = {};
  if (process.env.RAMSPAN_PROXY_KEY) headers["x-ramspan-proxy-key"] = process.env.RAMSPAN_PROXY_KEY;
  let upstream: Response;
  try {
    upstream = await fetch(`${API_ORIGIN}/v1/champions/${version}/artifact`, { headers, cache: "no-store" });
  } catch {
    return Response.json(
      { error: { code: "unreachable", message: "The champion archive is taking a moment. Try again shortly." } },
      { status: 503, headers: { "cache-control": "no-store", "retry-after": "30" } },
    );
  }
  const out = new Headers();
  for (const name of PASS) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  if (!upstream.ok) out.set("cache-control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
