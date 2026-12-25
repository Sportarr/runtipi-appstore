import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  imageIsLate,
  imageIsPublished,
  isNewer,
  releaseVersion,
  storeVersion,
  withVersion,
  type StoreFiles,
} from "../scripts/update-sportarr";

const appFile = (name: string) => fs.readFileSync(path.join(process.cwd(), "apps", "sportarr", name), "utf-8");

const storeFiles = (): StoreFiles => ({
  config: appFile("config.json"),
  composeJson: appFile("docker-compose.json"),
  composeYml: appFile("docker-compose.yml"),
});

const NEXT = "99.0.0.9999";

describe("release tags", () => {
  test("a release tag gives its version", () => {
    expect(releaseVersion("v4.1.17.1127")).toBe("4.1.17.1127");
    expect(releaseVersion("4.1.17.1127")).toBe("4.1.17.1127");
  });

  test("a tag that is not a full version is refused", () => {
    for (const tag of ["v4.1.17", "dev", "v4.1.17.1127-beta", "v4.1.17.1127; rm -rf .", ""]) {
      expect(releaseVersion(tag)).toBeNull();
    }
  });

  test("versions compare by number, not by text", () => {
    expect(isNewer("4.1.17.1127", "4.1.7.1117")).toBe(true);
    expect(isNewer("4.1.7.1117", "4.1.17.1127")).toBe(false);
    expect(isNewer("4.1.17.1128", "4.1.17.1127")).toBe(true);
    expect(isNewer("4.1.17.1127", "4.1.17.1127")).toBe(false);
  });
});

describe("the store files", () => {
  test("all three files name the version of the store", () => {
    const files = storeFiles();
    const version = storeVersion(files);

    expect(files.composeJson).toContain(`"image": "sportarr/sportarr:${version}"`);
    expect(files.composeYml).toContain(`image: sportarr/sportarr:${version}`);
  });

  test("an update changes the version, the image tag, the store counter and the date", () => {
    const files = storeFiles();
    const before = JSON.parse(files.config);

    const next = withVersion(files, NEXT, 1800000000000);
    const after = JSON.parse(next.config);

    expect(after.version).toBe(NEXT);
    expect(after.tipi_version).toBe(before.tipi_version + 1);
    expect(after.updated_at).toBe(1800000000000);
    expect(next.composeJson).toContain(`"image": "sportarr/sportarr:${NEXT}"`);
    expect(next.composeYml).toContain(`image: sportarr/sportarr:${NEXT}`);
    expect(next.composeJson).not.toContain(before.version);
    expect(next.composeYml).not.toContain(before.version);
  });

  test("an update changes nothing else", () => {
    const files = storeFiles();
    const before = JSON.parse(files.config);

    const next = withVersion(files, NEXT, 1800000000000);
    const after = JSON.parse(next.config);

    expect({ ...after, version: before.version, tipi_version: before.tipi_version, updated_at: before.updated_at })
      .toEqual(before);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(next.config.endsWith("\n")).toBe(files.config.endsWith("\n"));
    expect(next.composeJson.replaceAll(NEXT, before.version)).toBe(files.composeJson);
    expect(next.composeYml.replaceAll(NEXT, before.version)).toBe(files.composeYml);
  });

  test("an update does not take a longer tag for the current one", () => {
    const files = storeFiles();
    const version = storeVersion(files);

    expect(() => withVersion({ ...files, composeYml: files.composeYml.replace(version, `${version}0`) }, NEXT, 1))
      .toThrow("docker-compose.yml");
    expect(() => withVersion({ ...files, composeJson: files.composeJson.replace(version, `${version}0`) }, NEXT, 1))
      .toThrow("docker-compose.json");
  });

  test("an update stops when a compose file does not name the current version", () => {
    const files = storeFiles();
    const version = storeVersion(files);

    expect(() => withVersion({ ...files, composeYml: files.composeYml.replace(version, "1.0.0.1") }, NEXT, 1))
      .toThrow("docker-compose.yml");
    expect(() => withVersion({ ...files, composeJson: files.composeJson.replace(version, "1.0.0.1") }, NEXT, 1))
      .toThrow("docker-compose.json");
  });
});

describe("the image check", () => {
  const hub = (status: number, architectures: string[]) => async (url: string) => {
    if (url.startsWith("https://auth.docker.io/")) return Response.json({ token: "t" });
    if (status !== 200) return new Response("", { status });
    return Response.json({ manifests: architectures.map((architecture) => ({ platform: { architecture } })) });
  };

  test("passes when every architecture is published", async () => {
    expect(await imageIsPublished(NEXT, ["arm64", "amd64"], hub(200, ["amd64", "arm64"]))).toBe(true);
  });

  test("fails while one architecture is missing", async () => {
    expect(await imageIsPublished(NEXT, ["arm64", "amd64"], hub(200, ["amd64"]))).toBe(false);
  });

  test("fails while the tag does not exist", async () => {
    expect(await imageIsPublished(NEXT, ["arm64", "amd64"], hub(404, []))).toBe(false);
  });

  test("reports an error from Docker Hub", async () => {
    await expect(imageIsPublished(NEXT, ["arm64", "amd64"], hub(500, []))).rejects.toThrow("500");
  });
});

describe("a missing image", () => {
  const released = "2026-12-22T12:00:00Z";
  const hours = (count: number) => Date.parse(released) + count * 60 * 60 * 1000;

  test("is not late in the first two days after the release", () => {
    expect(imageIsLate(released, hours(1))).toBe(false);
    expect(imageIsLate(released, hours(48))).toBe(false);
  });

  test("is late after two days", () => {
    expect(imageIsLate(released, hours(49))).toBe(true);
  });

  test("is not called late when the release has no readable date", () => {
    expect(imageIsLate(undefined, hours(1000))).toBe(false);
    expect(imageIsLate("soon", hours(1000))).toBe(false);
  });
});
