import assert from "node:assert/strict";
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { deployPlugin } from "./lib/deployment.mjs";

function fixture(t) {
  const base = realpathSync(tmpdir());
  const repository = mkdtempSync(join(base, "asset-hub-deploy-"));
  t.after(() => {
    assert.equal(dirname(resolve(repository)), base);
    assert.ok(repository.startsWith(join(base, "asset-hub-deploy-")));
    rmSync(repository, { recursive: true, force: true });
  });
  const workspace = join(repository, "测试 workspace");
  const plugin = join(repository, "apps/plugin");
  const dist = join(plugin, "dist");
  const target = join(workspace, "data/plugins/sy-asset-hub");
  for (const path of [dist, join(plugin, "public"), join(workspace, "conf"), join(workspace, "data")]) {
    mkdirSync(path, { recursive: true });
  }
  const manifest = readFileSync(new URL("../apps/plugin/public/plugin.json", import.meta.url));
  writeFileSync(join(plugin, "public/plugin.json"), manifest);
  writeFileSync(join(plugin, "package.json"), manifest);
  writeFileSync(join(dist, "plugin.json"), manifest);
  writeFileSync(join(dist, "avif-worker.js"), "worker");
  writeFileSync(join(dist, "LICENSE-avif.txt"), "notice");
  writeFileSync(join(dist, "index.js"), "new bundle");
  writeFileSync(join(dist, "icon.png"), readFileSync(new URL("../apps/plugin/public/icon.png", import.meta.url)));
  writeFileSync(join(dist, "package.zip"), "do not copy");
  for (const name of ["README.md", "README_zh_CN.md", "LICENSE"]) writeFileSync(join(repository, name), name);
  return { deploy: () => deployPlugin({ repository, workspace }), repository, workspace, target, dist, manifest };
}

test("install and update only the plugin runtime, icon, readmes and project license", (t) => {
  const { deploy, target, dist, manifest } = fixture(t);
  assert.equal(deploy(), target);
  assert.deepEqual(readdirSync(target).sort(), ["LICENSE", "LICENSE-avif.txt", "README.md", "README_zh_CN.md", "avif-worker.js", "icon.png", "index.js", "plugin.json"]);
  assert.deepEqual(readFileSync(join(target, "icon.png")), readFileSync(join(dist, "icon.png")));
  assert.deepEqual(readFileSync(join(target, "plugin.json")), manifest);
  writeFileSync(join(target, "settings.json"), "private");
  writeFileSync(join(dist, "index.js"), "next build");
  deploy();
  assert.equal(readFileSync(join(target, "index.js"), "utf8"), "next build");
  assert.equal(readFileSync(join(target, "settings.json"), "utf8"), "private");
});

test("install README images without following a screenshots junction", (t) => {
  const { deploy, repository, workspace, target, dist } = fixture(t);
  const image = "screenshots/uploads-en.png";
  mkdirSync(join(repository, "screenshots"));
  writeFileSync(join(repository, image), readFileSync(join(dist, "icon.png")));
  writeFileSync(join(repository, "README.md"), `![Uploads](${image})`);
  mkdirSync(target, { recursive: true });
  symlinkSync(join(workspace, "conf"), join(target, "screenshots"), "junction");
  assert.throws(deploy, /普通目录/);
  assert.ok(!existsSync(join(workspace, "conf/uploads-en.png")));
  rmSync(join(target, "screenshots"));
  deploy();
  assert.deepEqual(readFileSync(join(target, image)), readFileSync(join(repository, image)));
});

test("an older local installation without a repository URL can be upgraded", (t) => {
  const { deploy, target, manifest } = fixture(t);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "plugin.json"), '{"name":"sy-asset-hub","version":"0.0.0"}');
  writeFileSync(join(target, "index.js"), "old bundle");
  deploy();
  assert.deepEqual(readFileSync(join(target, "plugin.json")), manifest);
  assert.equal(readFileSync(join(target, "index.js"), "utf8"), "new bundle");
});

test("refuse an unrelated installation or a directory without a manifest", (t) => {
  const { deploy, target } = fixture(t);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "index.js"), "unrelated");
  for (const manifest of [null, { name: "other" }, { name: "sy-asset-hub", url: "other" }]) {
    if (manifest) writeFileSync(join(target, "plugin.json"), JSON.stringify(manifest));
    assert.throws(deploy, /目标目录/);
    assert.equal(readFileSync(join(target, "index.js"), "utf8"), "unrelated");
  }
});

test("stale builds and invalid workspaces fail before installation", (t) => {
  const { deploy, workspace, target, dist, manifest } = fixture(t);
  writeFileSync(join(dist, "plugin.json"), "{}");
  assert.throws(deploy, /Rebuild/);
  writeFileSync(join(dist, "plugin.json"), manifest);
  rmSync(join(workspace, "conf"), { recursive: true });
  assert.throws(deploy, /普通目录/);
  assert.ok(!existsSync(target));
});

test("a plugins junction cannot redirect deployment", (t) => {
  const { deploy, workspace, target } = fixture(t);
  symlinkSync(join(workspace, "conf"), dirname(target), "junction");
  assert.throws(deploy, /普通目录/);
  assert.ok(!existsSync(target));
});

test("preflight all paths before replacing the first file", (t) => {
  const { deploy, target, workspace, dist } = fixture(t);
  deploy();
  linkSync(join(target, "README.md"), join(workspace, "linked"));
  writeFileSync(join(dist, "index.js"), "do not write");
  assert.throws(deploy, /拒绝覆盖/);
  assert.equal(readFileSync(join(target, "index.js"), "utf8"), "new bundle");
});
