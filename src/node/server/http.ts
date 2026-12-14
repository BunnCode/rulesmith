import type { IncomingMessage, ServerResponse } from "node:http";

/** A request the API could not serve: answered with `status` and `{ error: message }`. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** Read a JSON request body (at most `limit` bytes). */
export async function readJson(req: IncomingMessage, limit = 8 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, "request body too large");
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new HttpError(400, `invalid JSON body: ${(e as Error).message}`);
  }
}

export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  /** Named path segments, e.g. { family, name } for /api/rulesets/:family/:name. */
  params: Record<string, string>;
}

/** Return a value to send it as JSON (200); return undefined if the handler answered itself. */
type Handler = (ctx: RouteContext) => unknown | Promise<unknown>;

/** A tiny method + path router: `/api/rulesets/:family/:name` style patterns, no dependencies. */
export class Router {
  private routes: { method: string; parts: string[]; handler: Handler }[] = [];

  on(method: string, pattern: string, handler: Handler): this {
    this.routes.push({ method, parts: pattern.split("/").filter(Boolean), handler });
    return this;
  }

  /** Handle the request if a route matches. Returns false when none does. */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const segs = url.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
    let pathMatched = false;
    for (const r of this.routes) {
      if (r.parts.length !== segs.length) continue;
      const params: Record<string, string> = {};
      if (!r.parts.every((p, i) => (p.startsWith(":") ? ((params[p.slice(1)] = segs[i]), true) : p === segs[i]))) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      try {
        const out = await r.handler({ req, res, url, params });
        if (out !== undefined && !res.headersSent) sendJson(res, 200, out);
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 500;
        if (!res.headersSent) sendJson(res, status, { error: (e as Error).message });
        else res.end();
      }
      return true;
    }
    if (pathMatched) { sendJson(res, 405, { error: `${req.method} not allowed here` }); return true; }
    return false;
  }
}
