import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { unzipSync } from "fflate";
import { packagePlugin } from "./lib/marketplace.mjs";

const icon = readFileSync(new URL("../apps/plugin/public/icon.png", import.meta.url));

function fixture(t) {
  const base = resolve(tmpdir());
  const root = mkdtempSync(join(base, "asset-hub-zip-"));
  t.after(() => {
    assert.equal(dirname(resolve(root)), base);
    assert.ok(root.startsWith(join(base, "asset-hub-zip-")));
    rmSync(root, { recursive: true, force: true });
  });
  const distribution = join(root, "dist");
  const manifest = JSON.parse(readFileSync(new URL("../apps/plugin/public/plugin.json", import.meta.url)));
  const pkg = JSON.parse(readFileSync(new URL("../apps/plugin/package.json", import.meta.url)));
  mkdirSync(distribution);
  writeFileSync(join(distribution, "avif-worker.js"), "worker");
  writeFileSync(join(distribution, "LICENSE-avif.txt"), "notice");
  writeFileSync(join(distribution, "index.js"), "module.exports = Plugin");
  writeFileSync(join(distribution, "icon.png"), icon);
  writeFileSync(join(distribution, "plugin.json"), JSON.stringify(manifest));
  writeFileSync(join(root, "README.md"), "Asset Hub");
  writeFileSync(join(root, "README_zh_CN.md"), "资源中心");
  writeFileSync(join(root, "LICENSE"), "MIT License\nCopyright Example");
  const build = (overrides) => packagePlugin({
    repository: root, distribution, expectedManifest: manifest, expectedPackage: pkg,
    runtimeNotices: "Library notices", tag: "v" + pkg.version, ...overrides,
  });
  return { root, distribution, manifest, build };
}

test("the package is deterministic and has only the runtime, docs and notices at its root", (t) => {
  const { build, manifest } = fixture(t);
  const first = build();
  const second = build();
  assert.equal(first.sha256, second.sha256);
  const files = unzipSync(readFileSync(first.path));
  assert.deepEqual(Object.keys(files).sort(), [
    "LICENSE", "LICENSE-avif.txt", "README.md", "README_zh_CN.md", "avif-worker.js", "icon.png", "index.js", "plugin.json", "third-party-runtime.txt",
  ]);
  assert.deepEqual(JSON.parse(Buffer.from(files["plugin.json"])), manifest);
  assert.deepEqual(Buffer.from(files[manifest.icon]), icon);
  assert.equal(Buffer.from(files["README_zh_CN.md"]).toString(), "资源中心");
  assert.equal(Buffer.from(files.LICENSE).toString(), "MIT License\nCopyright Example");
  assert.equal(Buffer.from(files["third-party-runtime.txt"]).toString(), "Library notices");
});

test("include only referenced screenshots with the same relative paths in both guides", (t) => {
  const { root, build } = fixture(t);
  mkdirSync(join(root, "screenshots"));
  for (const name of ["uploads-en", "uploads-zh", "unused"]) writeFileSync(join(root, "screenshots", name + ".png"), icon);
  writeFileSync(join(root, "README.md"), "![Uploads](screenshots/uploads-en.png)");
  writeFileSync(join(root, "README_zh_CN.md"), "![新上传的附件](screenshots/uploads-zh.png)");
  const files = unzipSync(readFileSync(build().path));
  for (const lang of ["en", "zh"]) assert.deepEqual(Buffer.from(files[`screenshots/uploads-${lang}.png`]), icon);
  assert.equal(files["screenshots/unused.png"], undefined);
  rmSync(join(root, "screenshots", "uploads-en.png"));
  assert.throws(build, /uploads-en.png/);
  writeFileSync(join(root, "README.md"), "![Other](screenshots/../other.png)");
  assert.throws(build, /Invalid README screenshot/);
});

test("reject missing, oversized or incorrectly sized icons", (t) => {
  const { distribution, build } = fixture(t);
  const path = join(distribution, "icon.png");
  rmSync(path);
  assert.throws(() => build(), /icon.png/);
  writeFileSync(path, Buffer.concat([icon, Buffer.alloc(64 * 1024)]));
  assert.throws(() => build(), /PNG icon/);
  const wrongSize = Buffer.from(icon);
  wrongSize.writeUInt32BE(32, 16);
  writeFileSync(path, wrongSize);
  assert.throws(() => build(), /PNG icon/);
});

test("a missing project license prevents distribution without replacing the previous archive", (t) => {
  const { root, build } = fixture(t);
  const { path } = build();
  const bytes = readFileSync(path);
  rmSync(join(root, "LICENSE"));
  assert.throws(() => build(), /LICENSE/);
  assert.deepEqual(readFileSync(path), bytes);
});

test("version mismatches, stale builds and missing assets leave a validated package intact", (t) => {
  const { build, manifest, distribution } = fixture(t);
  const { path } = build();
  const bytes = readFileSync(path);
  assert.throws(() => build({ tag: "vwrong" }), /tag must match/);
  assert.throws(() => build({ expectedPackage: { name: manifest.name, version: "different" } }), /versions/);
  assert.throws(() => build({ expectedManifest: { ...manifest, version: "different" } }), /Rebuild/);
  rmSync(join(distribution, "index.js"));
  assert.throws(() => build(), /index.js/);
  assert.deepEqual(readFileSync(path), bytes);
});

test("unexpected files and hard-linked output are rejected", (t) => {
  const { root, distribution, build } = fixture(t);
  const extra = join(distribution, "secret.txt");
  writeFileSync(extra, "unrelated");
  assert.throws(() => build(), /Unexpected build file/);
  rmSync(extra);
  const other = join(root, "other.zip");
  writeFileSync(other, "keep");
  linkSync(other, join(distribution, "package.zip"));
  assert.throws(() => build(), /Invalid package.zip/);
  assert.equal(readFileSync(other, "utf8"), "keep");
});
