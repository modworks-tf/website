/**
 * How many times each download has been downloaded, read when the site is
 * built (download-counts.ts), by the site's own /api/counts every half hour
 * (functions/api/counts.ts), and by the browser when that doesn't answer
 * (DownloadCounts.astro), so the numbers keep going up between deploys.
 * This file is shared by all three.
 *
 * Two places publish counts: GitHub, per file on every release, and
 * GameBanana, per file. Anything else (No Hats, from pevhs.ch) has no count.
 * A GitHub count is every file of every release, so it's the mod's whole
 * life, not just its current version. Where one repository holds several
 * mods (modworks-tf/mods), only the releases tagged for this one count.
 * A mod on both GitHub and GameBanana counts the two together.
 */

/**
 * Where a count comes from, as one string, so the page can name it on an
 * element and the browser can look it up again:
 * "gh:owner/repo", "gh:owner/repo:tag-prefix-", "gb:fileId" or, for a
 * whole GameBanana mod page, "gbm:modId"; several joined by "+" are their sum.
 */
export type CountKey = string;

/**
 * The count's key for a mod: its download link's, plus its GameBanana page's
 * if it names one. A GameBanana file is already in its page's count, so a
 * download from GameBanana counts just the page.
 */
export function countKeyFor(item: { href?: string; gamebanana?: number }): CountKey | null {
  const own = countKeyOf(item.href);
  if (!item.gamebanana) return own;
  const page = `gbm:${item.gamebanana}`;
  return own?.startsWith("gh:") ? `${own}+${page}` : page;
}

/** The count's key for a download link, or null for a site that publishes none. */
export function countKeyOf(href?: string): CountKey | null {
  if (!href) return null;
  // A release's file, or ".../releases/latest/download/<file>", the newest release's.
  const github = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/(?:latest\/download|download\/([^/]+))\//.exec(href);
  if (github) {
    // "black-skybox-1.0" shares its repository; "v1.4.1", "1.4.1" and "beta18" have one each.
    const prefix = github[2] && /^(.+-)v?\d[\w.]*$/.exec(github[2])?.[1];
    return prefix ? `gh:${github[1]}:${prefix}` : `gh:${github[1]}`;
  }
  const gamebanana = /^https:\/\/gamebanana\.com\/dl\/(\d+)/.exec(href);
  if (gamebanana) return `gb:${gamebanana[1]}`;
  return null;
}

/** The key for every download of a repository's releases, e.g. Cryptic's. */
export const repoKey = (repo: string): CountKey => `gh:${repo}`;

/** Which site counts it, for a line of small print: "GitHub and GameBanana" for both. */
export function counterOf(key: CountKey) {
  const sites = new Set(key.split("+").map((part) => (part.startsWith("gb") ? "GameBanana" : "GitHub")));
  return [...sites].sort((a, b) => (a === "GitHub" ? -1 : b === "GitHub" ? 1 : 0)).join(" and ");
}

interface GitHubRelease {
  tag_name: string;
  assets: { name: string; download_count: number }[];
}

/**
 * Every release of a repository, asked for once however many of its mods
 * want a count (modworks-tf/mods holds two).
 */
const releaseLists = new Map<string, { at: number; pending: Promise<GitHubRelease[] | null> }>();

/**
 * How to ask. A server should send a User-Agent, which GitHub turns requests
 * away without; a browser sends its own (setting one would cost an extra
 * request first). A token lifts GitHub's limit of 60 an hour.
 */
export interface AskOptions {
  token?: string;
  userAgent?: string;
}

function fetchReleases(repo: string, { token, userAgent }: AskOptions = {}): Promise<GitHubRelease[] | null> {
  // Kept a minute: long enough for one page, or one build, to share it.
  const kept = releaseLists.get(repo);
  if (kept && Date.now() - kept.at < 60_000) return kept.pending;
  const pending = (async () => {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (userAgent) headers["User-Agent"] = userAgent;
    const all: GitHubRelease[] = [];
    for (let page = 1; page <= 10; page++) {
      const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, { headers });
      if (!response.ok) return null;
      const releases = (await response.json()) as GitHubRelease[];
      all.push(...releases);
      if (releases.length < 100) break;
    }
    return all;
  })().catch(() => null);
  releaseLists.set(repo, { at: Date.now(), pending });
  // A refusal isn't kept.
  pending.then((releases) => releases || releaseLists.delete(repo));
  return pending;
}

async function fetchGitHub(repo: string, prefix: string | undefined, options: AskOptions): Promise<number | null> {
  const releases = await fetchReleases(repo, options);
  if (!releases) return null;
  let total = 0;
  for (const release of releases) {
    if (prefix && !release.tag_name.startsWith(prefix)) continue;
    for (const asset of release.assets) {
      // A checksum to check a download against isn't one more download.
      if (!/\.(sha256|sha512|md5|sig|asc)$/i.test(asset.name)) total += asset.download_count;
    }
  }
  return total;
}

/** One file's count, or a whole mod page's. */
async function fetchGameBanana(model: "File" | "Mod", id: string, { userAgent }: AskOptions): Promise<number | null> {
  const response = await fetch(`https://gamebanana.com/apiv11/${model}/${id}?_csvProperties=_nDownloadCount`, {
    headers: userAgent ? { "User-Agent": userAgent } : {},
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { _nDownloadCount?: number };
  return typeof data._nDownloadCount === "number" ? data._nDownloadCount : null;
}

/**
 * Asks the count's site for it: null if it doesn't answer. Both sites allow
 * a page on another site to ask, so the browser uses this too.
 */
export async function fetchCount(key: CountKey, options: AskOptions = {}): Promise<number | null> {
  if (key.includes("+")) {
    // Only if every part answers: a sum missing one would go down.
    const parts = await Promise.all(key.split("+").map((part) => fetchCount(part, options)));
    return parts.every((part) => part !== null) ? parts.reduce<number>((sum, part) => sum + part!, 0) : null;
  }
  const [kind, id, prefix] = key.split(":");
  const pending =
    kind === "gh" ? fetchGitHub(id, prefix, options) : fetchGameBanana(kind === "gbm" ? "Mod" : "File", id, options);
  return pending.catch(() => null);
}

/**
 * Every count the site shows: each mod's that has one, and Cryptic's. The
 * site's /api/counts answers for these and no others.
 */
export function siteCountKeys(items: { href?: string; gamebanana?: number }[], extra: CountKey[]): CountKey[] {
  const keys = [...items.map(countKeyFor), ...extra].filter((key): key is CountKey => key !== null);
  return [...new Set(keys)];
}

/** "65,391". */
export const formatCount = (count: number) => count.toLocaleString("en-US");

/** "65.4k", "1.2M", or the number itself under a thousand. */
export function formatShort(count: number) {
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${(count / 1000).toFixed(count < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}
