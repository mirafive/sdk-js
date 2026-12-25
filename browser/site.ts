/**
 * What a page of the browser suite talks to, on one origin: the customer's site, the CDN with the
 * built script files, and an ingest that keeps what it got and counts each event id once, as the
 * real one does.
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";

const DIST = new URL("../packages/web/dist/", import.meta.url);

export interface WireEvent {
  event_id: string;
  event: string;
  timestamp: string;
  anonymous_id?: string;
  user_id?: string;
  properties: Record<string, unknown>;
  consent: { analytics: string; marketing: string };
  context: { page: { url: string; referrer?: string; title?: string } };
}

/** One chunk of a recording, unpacked. */
export interface Chunk {
  seq: number;
  /** The gzip body as it arrived. */
  bytes: number;
  events: { type: number; data: Record<string, unknown> }[];
}

export interface Page {
  html: string;
  headers?: Record<string, string>;
}

export interface Site {
  origin: string;
  /** Pages by path. */
  pages: Record<string, Page | string>;
  /** What the ingest does: takes events, or answers 503. */
  ingest: "up" | "down";
  /** The session the ingest records from its next answer on; `undefined` records nothing. */
  recorded?: string;
  /** What the ingest answers when a page asks for the variants of its tests, and what was asked. */
  variants: Record<string, { variant: string; counts: boolean }>;
  asked: { method?: string; body: Record<string, unknown> }[];
  /** The chunks of the recording that arrived, by their number. */
  chunks: Chunk[];
  /** Every request to the ingest that it took, in order. */
  batches: { path: string; events: WireEvent[]; bytes: number }[];
  /** The script files the page loaded. */
  files: string[];
  /** Every event that arrived, each id once. */
  events(): WireEvent[];
  close(): Promise<void>;
}

/** The two tags MIRA FIVE shows for a site. */
export const tag = (attributes = "", nonce = "") => `
<script${nonce && ` nonce="${nonce}"`}>
  window.mira = window.mira || function () { (mira.q = mira.q || []).push(arguments) };
</script>
<script async${nonce && ` nonce="${nonce}"`} src="/sdk/mira.js" data-key="mira_pk_test" ${attributes}></script>`;

export const html = (head: string, body = "<p>Hello</p>", title = "Shop") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;

export async function openSite(): Promise<Site> {
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname.startsWith("/sdk/")) {
        const file = url.pathname.slice(5);
        site.files.push(file);
        const code = await readFile(new URL(file.replace(/@[^/]+(?=\.js$)/, ""), DIST));
        response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
        response.end(code);
        return;
      }
      if (url.pathname.startsWith("/v1/")) {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        if (site.ingest === "down" || body.length > 512 * 1024) {
          response.writeHead(site.ingest === "down" ? 503 : 400).end("{}");
          return;
        }
        if (url.pathname === "/v1/experiments") {
          site.asked.push({ method: request.method, body: JSON.parse(body.toString("utf8")) });
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ experiments: site.variants }));
          return;
        }
        if (url.pathname === "/v1/replay") {
          const text = gunzipSync(body).toString("utf8");
          const events: Chunk["events"] = JSON.parse(text);
          site.chunks.push({
            seq: Number(url.searchParams.get("seq")),
            bytes: body.length,
            events,
          });
          site.chunks.sort((a, b) => a.seq - b.seq);
          response.writeHead(202, { "content-type": "application/json" }).end('{"ok":true}');
          return;
        }
        const { events }: { events: WireEvent[] } = JSON.parse(body.toString("utf8"));
        const known = new Set(site.events().map((event) => event.event_id));
        const fresh = events.filter((event) => !known.has(event.event_id)).length;
        site.batches.push({ path: url.pathname, events, bytes: body.length });
        response.writeHead(202, { "content-type": "application/json" });
        const answer = { accepted: fresh, duplicates: events.length - fresh, rejected: [] };
        const replay = site.recorded && {
          session_id: site.recorded,
          masking: "standard",
          never_record: [],
          sensitive: [],
        };
        response.end(JSON.stringify(replay ? { ...answer, replay } : answer));
        return;
      }
      const page = site.pages[url.pathname];
      if (page === undefined) {
        response.writeHead(404, { "content-type": "text/html" }).end("nothing here");
        return;
      }
      const { html: text, headers } = typeof page === "string" ? { html: page } : page;
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers });
      response.end(text);
    })().catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("the site has no port");
  const site: Site = {
    origin: `http://localhost:${address.port}`,
    pages: {},
    ingest: "up",
    variants: {},
    asked: [],
    chunks: [],
    batches: [],
    files: [],
    events: () => [
      ...new Map(
        site.batches.flatMap((batch) => batch.events).map((event) => [event.event_id, event]),
      ).values(),
    ],
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  return site;
}
