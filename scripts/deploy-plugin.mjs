import assert from "node:assert/strict";
import { resolve } from "node:path";
import { deployPlugin } from "./lib/deployment.mjs";

const args = process.argv.slice(2);
assert.ok(args.length <= 1, "用法：pnpm build [工作空间绝对路径]");
const workspace = args[0] ?? "E:/Data/Siyuan";
const target = deployPlugin({ repository: resolve(import.meta.dirname, ".."), workspace });
console.log(`资源中心已部署到 ${target}\n请重新加载思源。首次安装后，在插件设置中启用「资源中心」。`);
