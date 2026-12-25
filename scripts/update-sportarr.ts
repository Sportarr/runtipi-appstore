// Keep the store on the latest Sportarr release.
//
// The script reads the latest release of Sportarr/Sportarr, and it changes
// the three app files only when that release is newer than the store and
// its image is on Docker Hub for every supported architecture.
//
// The script uses no packages, so the workflow can run it before anything
// is installed.
//
// Usage: bun ./scripts/update-sportarr.ts
import fs from "node:fs/promises";
import path from "node:path";

const IMAGE = "sportarr/sportarr";
const RELEASE_API = "https://api.github.com/repos/Sportarr/Sportarr/releases/latest";
const APP_DIR = path.join(import.meta.dir, "..", "apps", "sportarr");
const REQUEST_TIMEOUT_MS = 20_000;
// An image can come some time after its release. After this many hours a
// missing image is a fault, and the run must fail.
const IMAGE_GRACE_HOURS = 48;

export type StoreFiles = {
  config: string;
  composeJson: string;
  composeYml: string;
};

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The version in a release tag, or null when the tag is not a Sportarr version. */
export function releaseVersion(tag: string): string | null {
  const version = tag.startsWith("v") ? tag.slice(1) : tag;
  return /^\d+\.\d+\.\d+\.\d+$/.test(version) ? version : null;
}

export function isNewer(candidate: string, current: string): boolean {
  const a = candidate.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

export function storeVersion(files: StoreFiles): string {
  return JSON.parse(files.config).version;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The three files with the new version. Every other byte stays as it is. */
export function withVersion(files: StoreFiles, version: string, now: number): StoreFiles {
  const config = JSON.parse(files.config);
  const from = `${IMAGE}:${config.version}`;
  const to = `${IMAGE}:${version}`;
  // Each pattern ends where the tag ends, so 1.2.3.4 does not match 1.2.3.40.
  const jsonImage = `"image": "${from}"`;
  const ymlImage = new RegExp(`^(\\s*image:\\s*)${escaped(from)}(\\s*)$`, "m");
  if (!files.composeJson.includes(jsonImage)) {
    throw new Error(`docker-compose.json does not use ${from}`);
  }
  if (!ymlImage.test(files.composeYml)) {
    throw new Error(`docker-compose.yml does not use ${from}`);
  }

  config.version = version;
  // Runtipi offers an update only when this number goes up.
  config.tipi_version += 1;
  config.updated_at = now;

  return {
    config: JSON.stringify(config, null, 2) + (files.config.endsWith("\n") ? "\n" : ""),
    composeJson: files.composeJson.replace(jsonImage, `"image": "${to}"`),
    composeYml: files.composeYml.replace(ymlImage, `$1${to}$2`),
  };
}

/** True when Docker Hub has the image tag for every architecture in the list. */
export async function imageIsPublished(
  version: string,
  architectures: string[],
  fetchFn: Fetch = fetch,
): Promise<boolean> {
  const auth = await fetchFn(
    `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${IMAGE}:pull`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );
  if (!auth.ok) throw new Error(`Docker Hub refused a token with status ${auth.status}`);
  const { token } = (await auth.json()) as { token: string };

  const manifest = await fetchFn(`https://registry-1.docker.io/v2/${IMAGE}/manifests/${version}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (manifest.status === 404) return false;
  if (!manifest.ok) throw new Error(`Docker Hub answered ${manifest.status} for ${IMAGE}:${version}`);

  const index = (await manifest.json()) as { manifests?: { platform?: { architecture?: string } }[] };
  const published = new Set((index.manifests ?? []).map((entry) => entry.platform?.architecture));
  return architectures.every((architecture) => published.has(architecture));
}

/** True when a release is older than the time that its image may take. */
export function imageIsLate(publishedAt: string | undefined, now: number): boolean {
  const published = Date.parse(publishedAt ?? "");
  // A release with no readable date is not called late.
  if (Number.isNaN(published)) return false;
  return now - published > IMAGE_GRACE_HOURS * 60 * 60 * 1000;
}

async function latestRelease(fetchFn: Fetch = fetch): Promise<{ version: string; publishedAt?: string }> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "sportarr-runtipi-appstore",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetchFn(RELEASE_API, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for the latest release`);
  const { tag_name: tag, published_at: publishedAt } = (await response.json()) as {
    tag_name: string;
    published_at?: string;
  };
  const version = releaseVersion(tag);
  if (!version) throw new Error(`The latest release tag "${tag}" is not a Sportarr version`);
  return { version, publishedAt };
}

async function main() {
  const read = (name: string) => fs.readFile(path.join(APP_DIR, name), "utf-8");
  const files: StoreFiles = {
    config: await read("config.json"),
    composeJson: await read("docker-compose.json"),
    composeYml: await read("docker-compose.yml"),
  };
  const current = storeVersion(files);
  const { version: latest, publishedAt } = await latestRelease();

  if (!isNewer(latest, current)) {
    console.log(`The store has ${current} and the latest release is ${latest}. Nothing to do.`);
    return;
  }
  const architectures: string[] = JSON.parse(files.config).supported_architectures;
  if (!(await imageIsPublished(latest, architectures))) {
    const missing =
      `${IMAGE}:${latest} is not on Docker Hub for ${architectures.join(" and ")}. ` +
      `The store stays on ${current}.`;
    // A green run with a warning gets no attention. A failed run does.
    if (imageIsLate(publishedAt, Date.now())) {
      throw new Error(`Sportarr ${latest} was released more than ${IMAGE_GRACE_HOURS} hours ago, and ${missing}`);
    }
    // GitHub shows this line as a warning on the run.
    console.log(`::warning::Sportarr ${latest} is released, but ${missing}`);
    return;
  }

  const next = withVersion(files, latest, Date.now());
  // config.json holds the version that the next run reads. It is written
  // last, so a run that stops halfway is not taken for a finished one.
  await fs.writeFile(path.join(APP_DIR, "docker-compose.json"), next.composeJson);
  await fs.writeFile(path.join(APP_DIR, "docker-compose.yml"), next.composeYml);
  await fs.writeFile(path.join(APP_DIR, "config.json"), next.config);
  console.log(`Updated the store from ${current} to ${latest}.`);

  // The workflow commits only when this output is set.
  if (process.env.GITHUB_OUTPUT) {
    await fs.appendFile(process.env.GITHUB_OUTPUT, `version=${latest}\n`);
  }
}

if (import.meta.main) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    // GitHub shows a line with this prefix as an error on the run.
    console.error(process.env.GITHUB_ACTIONS ? `::error::${message}` : message);
    process.exit(1);
  });
}
