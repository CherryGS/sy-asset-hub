import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync, zipSync } from "fflate";

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const docs = ["README.md", "README_zh_CN.md"];
const outputs = ["index.js", "plugin.json", "avif-worker.js", "LICENSE-avif.txt", "icon.png"];

export function validateMarketplaceManifest(manifest, pkg, tag) {
  assert.match(manifest.name, /^[a-z0-9-]+$/);
  assert.equal(manifest.name, pkg.name, "Plugin and package names must agree");
  assert.equal(manifest.version, pkg.version, "Plugin and package versions must agree");
  assert.match(manifest.version, semver);
  if (tag !== undefined) assert.equal(tag, "v" + manifest.version, "Release tag must match plugin version");
  assert.ok(manifest.author?.trim(), "An author is required");
  assert.match(manifest.url, /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[a-z0-9-]+$/, "Expected GitHub repository URL");
  assert.ok(manifest.url.endsWith("/" + manifest.name), "Expected a repository matching the plugin ID");
  assert.match(manifest.minAppVersion, semver);
  for (const field of ["displayName", "description", "readme"]) {
    const labels = manifest[field];
    assert.ok(labels?.default, "Missing " + field + ".default");
    for (const [locale, text] of Object.entries(labels)) {
      if (locale !== "default") assert.equal(Intl.getCanonicalLocales(locale)[0], locale);
      assert.ok(typeof text === "string" && text.trim(), "Invalid " + field);
      if (field === "readme") assert.ok(docs.includes(text), "Unexpected readme path");
    }
  }
}

function readAsset(directory, name) {
  const path = join(directory, name);
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.nlink === 1 && stat.size > 0, "Invalid package asset " + name);
  return readFileSync(path);
}

export function readPluginBuild({ repository, distribution, expectedManifest, expectedPackage, tag }) {
  assert.ok(lstatSync(distribution).isDirectory(), "Expected a local build directory");
  // The stylesheet lives in the JS bundle and is mounted in a ShadowRoot.
  // Never copy a whole working directory or a previous archive into the ZIP.
  for (const name of readdirSync(distribution)) {
    assert.ok(outputs.includes(name) || name === "package.zip", "Unexpected build file " + name);
  }
  const entries = {};
  for (const name of outputs) entries[name] = readAsset(distribution, name);
  const manifest = JSON.parse(entries["plugin.json"].toString("utf8"));
  assert.deepEqual(manifest, expectedManifest, "Rebuild after changing plugin.json");
  validateMarketplaceManifest(manifest, expectedPackage, tag);
  assert.equal(manifest.icon, "icon.png", "Expected the packaged plugin icon");
  const icon = entries[manifest.icon];
  assert.ok(icon.length >= 24 && icon.length <= 64 * 1024 && icon.toString("hex", 0, 8) === "89504e470d0a1a0a"
    && icon.readUInt32BE(16) === 160 && icon.readUInt32BE(20) === 160, "Expected a 160 × 160 PNG icon up to 64 KiB");
  for (const name of [...docs, "LICENSE"]) entries[name] = readAsset(repository, name);
  // Preserve relative image links in the installed guides without shipping unused captures.
  const screenshots = new Set();
  for (const doc of docs) {
    for (const [, path] of entries[doc].toString("utf8").matchAll(/!\[[^\]\n]*\]\((screenshots\/[^)\n]+)\)/g)) {
      assert.match(path, /^screenshots\/[a-z0-9-]+\.png$/, "Invalid README screenshot");
      screenshots.add(path);
    }
  }
  if (screenshots.size) {
    assert.ok(lstatSync(join(repository, "screenshots")).isDirectory(), "Expected a local screenshots directory");
    for (const path of screenshots) entries[path] = readAsset(repository, path);
  }
  return entries;
}

export function packagePlugin(options) {
  const { distribution, runtimeNotices } = options;
  const entries = readPluginBuild(options);
  assert.ok(runtimeNotices.trim(), "Missing third-party notices");
  entries["third-party-runtime.txt"] = Buffer.from(runtimeNotices);

  const archive = zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1) });
  const files = unzipSync(archive);
  assert.deepEqual(Object.keys(files).sort(), Object.keys(entries).sort());
  for (const [name, original] of Object.entries(entries)) {
    assert.ok(original.equals(files[name]), "Archive content mismatch " + name);
  }
  const path = join(distribution, "package.zip");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  assert.ok(!stat || (stat.isFile() && stat.nlink === 1), "Invalid package.zip output");
  writeFileSync(path, archive);
  return {
    path, version: options.expectedManifest.version, files: Object.keys(entries), bytes: archive.length,
    sha256: createHash("sha256").update(archive).digest("hex"),
  };
}
