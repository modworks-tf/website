/**
 * /api/counts: every download count on the site in one answer, read from
 * GitHub and GameBanana at most once every half hour.
 *
 * Cloudflare Pages runs this (it's a Pages Function: anything under
 * functions/ is), and keeps its answer in Cloudflare's cache, so however
 * many people open the site, GitHub and GameBanana are asked a couple of
 * times an hour rather than by every visitor. The browser asks here first
 * (DownloadCounts.astro) and only asks the sites itself if this doesn't
 * answer, as on the dev server, which doesn't run it.
 *
 * Where a site won't answer, the last count it gave stands in; that's kept
 * for a month. GitHub allows 60 asks an hour from one address, and
 * Cloudflare's share theirs: a GITHUB_TOKEN set in the Pages project's
 * settings (Settings → Variables and Secrets) lifts that.
 */
import { mods } from "../../src/data/tf2";
import { REPO } from "../../src/lib/releases";
import { fetchCount, siteCountKeys } from "../../src/lib/downloads";

/** How long one reading is used for, in seconds. */
const FRESH_FOR = 30 * 60;
/** A reading with a count missing is tried again sooner. */
const RETRY_AFTER = 5 * 60;
/** How long the last count each site gave is kept, for when it won't answer. */
const KEEP_FOR = 30 * 24 * 60 * 60;
/** How long a browser may reuse this answer without asking. */
const BROWSER_FOR = 10 * 60;

const KEYS = siteCountKeys(mods, [`gh:${REPO}`]);

type Counts = Record<string, number | null>;
interface Reading {
  at: number;
  counts: Counts;
}

// The few parts of Cloudflare's runtime this uses.
interface Context {
  request: Request;
  env: { GITHUB_TOKEN?: string };
  waitUntil(promise: Promise<unknown>): void;
}
declare const caches: { default: { match(key: Request): Promise<Response | undefined>; put(key: Request, response: Response): Promise<void> } };

const json = (reading: Reading, seconds: number) =>
  new Response(JSON.stringify(reading), {
    headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${seconds}` },
  });

export async function onRequestGet(context: Context): Promise<Response> {
  const { request, env } = context;
  const origin = new URL(request.url).origin;
  // The cache's own keys: this answer, and the last count of each.
  const freshKey = new Request(`${origin}/api/counts?reading`);
  const lastKey = new Request(`${origin}/api/counts?last`);
  const cache = caches.default;

  const cached = await cache.match(freshKey);
  if (cached) return json((await cached.json()) as Reading, BROWSER_FOR);

  const options = { token: env.GITHUB_TOKEN, userAgent: "modworks.tf" };
  const [values, last] = await Promise.all([
    Promise.all(KEYS.map((key) => fetchCount(key, options))),
    cache.match(lastKey).then((response) => (response ? (response.json() as Promise<Reading>) : null)),
  ]);

  const counts: Counts = {};
  let missing = false;
  KEYS.forEach((key, i) => {
    counts[key] = values[i] ?? last?.counts[key] ?? null;
    if (values[i] === null) missing = true;
  });
  const reading: Reading = { at: Date.now(), counts };

  context.waitUntil(
    Promise.all([
      cache.put(freshKey, json(reading, missing ? RETRY_AFTER : FRESH_FOR)),
      cache.put(lastKey, json(reading, KEEP_FOR)),
    ])
  );
  return json(reading, BROWSER_FOR);
}
