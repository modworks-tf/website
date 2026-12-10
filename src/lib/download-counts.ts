/**
 * Download counts for the pages as they're built, or as the dev server draws
 * them: lib/downloads.ts asks, and this keeps the answers.
 *
 * GitHub allows 60 asks an hour from one address without a token. The dev
 * server draws a page on every visit, and Cloudflare's builders share their
 * addresses, so both run out. Each count is therefore saved to disk with
 * when it was read: one under ten minutes old is used as it is, and when a
 * site won't answer, the last count it gave is used instead of none. A
 * GITHUB_TOKEN (in .env, or the build's environment) lifts the limit.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchCount, type CountKey } from "./downloads";

const FRESH_FOR = 10 * 60 * 1000;
const FILE = new URL("../../node_modules/.cache/modworks/download-counts.json", import.meta.url);

type Saved = Record<CountKey, { at: number; value: number }>;

let saved: Promise<Saved> | null = null;
const load = () =>
  (saved ??= readFile(FILE, "utf8")
    .then((text) => JSON.parse(text) as Saved)
    .catch((): Saved => ({})));

// Many counts land at once; they're written together, one write at a time.
let writing = Promise.resolve();
function save(all: Saved) {
  writing = writing
    .then(async () => {
      await mkdir(new URL(".", FILE), { recursive: true });
      await writeFile(FILE, JSON.stringify(all, null, 2));
    })
    .catch(() => {});
}

const token = import.meta.env.GITHUB_TOKEN ?? process.env.GITHUB_TOKEN;
const asking = new Map<CountKey, Promise<number | null>>();

/** A download's count, or null if its site has never answered (or publishes none). */
export async function getCount(key: CountKey | null): Promise<number | null> {
  if (!key) return null;
  const all = await load();
  const known = all[key];
  if (known && Date.now() - known.at < FRESH_FOR) return known.value;

  let pending = asking.get(key);
  if (!pending) {
    pending = fetchCount(key, { token, userAgent: "modworks.tf" }).then((value) => {
      asking.delete(key);
      if (value === null) return known?.value ?? null;
      all[key] = { at: Date.now(), value };
      save(all);
      return value;
    });
    asking.set(key, pending);
  }
  return pending;
}
