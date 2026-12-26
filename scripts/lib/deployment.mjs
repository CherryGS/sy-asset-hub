import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { readPluginBuild } from "./marketplace.mjs";

const pluginId = "sy-asset-hub";
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
const json = (path) => JSON.parse(readFileSync(path, "utf8"));

function directory(path, required = true) {
  const entry = stat(path);
  if (!required && !entry) return false;
  assert.ok(entry?.isDirectory() && !entry.isSymbolicLink(), `需要普通目录：${path}`);
  return true;
}

// Replace each file from the same directory so a reload cannot read a half-written bundle.
function replace(path, bytes) {
  const temporary = path + "." + randomUUID() + ".tmp";
  const fd = openSync(temporary, "wx");
  try {
    try {
      writeFileSync(fd, bytes);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

export function deployPlugin({ repository, workspace }) {
  assert.ok(isAbsolute(workspace), "请指定思源工作空间的绝对路径");
  const plugin = join(repository, "apps/plugin");
  const expectedManifest = json(join(plugin, "public/plugin.json"));
  assert.equal(expectedManifest.name, pluginId);
  const files = readPluginBuild({
    repository, distribution: join(plugin, "dist"), expectedManifest,
    expectedPackage: json(join(plugin, "package.json")),
  });

  directory(workspace);
  directory(join(workspace, "conf"));
  directory(join(workspace, "data"));
  const plugins = join(workspace, "data/plugins");
  directory(plugins, false);
  const target = join(plugins, pluginId);
  const installed = directory(target, false) && readdirSync(target).length > 0;
  const screenshots = Object.keys(files).some(name => name.startsWith("screenshots/"));
  const imageDirectory = join(target, "screenshots");
  if (screenshots) directory(imageDirectory, false);
  // Publish the manifest last, once its entry point and readmes are present.
  const names = Object.keys(files).filter((name) => name !== "plugin.json");
  names.push("plugin.json");
  const previous = new Map();
  for (const name of names) {
    const path = join(target, name);
    const entry = stat(path);
    if (!entry) continue;
    assert.ok(entry.isFile() && entry.nlink === 1, `拒绝覆盖链接或非普通文件：${path}`);
    previous.set(name, readFileSync(path));
  }
  if (installed) {
    // Older local builds predate the repository URL and only shipped the two runtime files.
    const manifest = JSON.parse(previous.get("plugin.json")?.toString() ?? "null");
    assert.ok(manifest?.name === pluginId && (!manifest.url || manifest.url === expectedManifest.url),
      `目标目录不属于当前插件：${target}`);
  }

  mkdirSync(target, { recursive: true });
  if (screenshots) mkdirSync(imageDirectory, { recursive: true });
  const changed = [];
  try {
    for (const name of names) {
      if (previous.get(name)?.equals(files[name])) continue;
      replace(join(target, name), files[name]);
      changed.push(name);
    }
  } catch (error) {
    for (const name of changed.reverse()) {
      const path = join(target, name);
      if (previous.has(name)) replace(path, previous.get(name));
      else unlinkSync(path);
    }
    throw error;
  }
  return target;
}
