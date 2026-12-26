import type { APIFormData, AssetRelinkMappingInput, EventBus, IEventBusMap, UploadAssetRequestInput } from "siyuan";
import { editorScope, inspectUploadFolder } from "../importScope";
import { managedFiles, reference } from "../managedFile";
import type { UsageService } from "../usage";
import { requestPath } from "../usageEvidence";
import { post } from "../workspace";
import { batchConversion } from "./batch";
import { imagePath, manualDuration, replace, type Target } from "./manual";
import { t } from "./results";
import { avifName, type AvifOptions } from "./selection";
import { runWorker } from "./worker";

type ImageMenu = IEventBusMap["open-menu-image"];
type Host = Pick<typeof import("siyuan"), "fetchSyncPost" | "showMessage" | "hideMessage" | "confirm">;
type Selection = Target & { raw: string; documentPath?: string };
export type ResourceAction = (path: string) => { label: string; click(): void } | undefined;

function selectedImage({ element, protyle }: ImageMenu) {
  const image = element.querySelector("img");
  const source = image?.dataset.src;
  const path = source && imagePath(source);
  const block = element.closest<HTMLElement>("[data-node-id]");
  const blockID = block?.dataset.nodeId;
  const notebook = protyle.notebookId;
  const rootID = protyle.block?.rootID;
  const documentPath = protyle.path;
  if (!image || !path || !blockID || !notebook || !rootID) return;

  function current() {
    const editor = protyle.wysiwyg?.element;
    const book = window.siyuan.notebooks?.find(item => item.id === notebook);
    return window.siyuan.config?.readonly === false && !window.siyuan.isPublish &&
      book?.closed === false && !book.encrypted && protyle.disabled === false && !protyle.lite &&
      protyle.path === documentPath && protyle.notebookId === notebook && protyle.block?.rootID === rootID &&
      !!editor && editor.contains(element) && element.isConnected &&
      !element.closest('[data-readonly="true"], .protyle-wysiwyg__embed, .mindmap-view__preview-block, [data-type="NodeBlockQueryEmbed"]') &&
      element.closest("[data-node-id]") === block && block?.dataset.nodeId === blockID &&
      element.querySelector("img") === image && image?.dataset.src === source;
  }
  if (current()) return { path, raw: source, editor: { notebook, rootID, blockID }, documentPath, current };
}

async function verify(path: string, signal: AbortSignal, selection?: Selection) {
  const target = reference(selection?.raw ?? requestPath(path) ?? null);
  if (!target || target.box) throw new Error("Invalid asset");
  if (selection?.editor) {
    const { notebook, rootID } = selection.editor;
    if (await editorScope(notebook, rootID, selection.documentPath, signal, target) !== "global") throw new Error("Private asset");
  }
  const [file] = await managedFiles([target], signal);
  if (file?.path !== path) throw new Error("Ambiguous asset");
  return localSize(path, signal);
}

async function localSize(path: string, signal: AbortSignal) {
  const stat = await post("/api/asset/statAsset", { path }, signal);
  if (!stat || stat.downloaded === false || !Number.isSafeInteger(stat.size) || stat.size <= 0) throw new Error("Unavailable asset");
  return stat.size;
}

async function readAsset(path: string, signal: AbortSignal, selection?: Selection) {
  const size = await verify(path, signal, selection);
  const response = await fetch("/" + requestPath(path), { signal, cache: "no-store", redirect: "error", mode: "same-origin" });
  if (response.status !== 200) throw new Error("Cannot read image");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== size) throw new Error("Changed asset");
  return bytes;
}

async function convert(path: string, signal: AbortSignal, deadline: number, quality: number, selection?: Selection) {
  const read = new AbortController();
  const timeout = setTimeout(() => read.abort(), Math.max(0, deadline - performance.now()));
  const name = path.slice(path.lastIndexOf("/") + 1);
  try {
    const bytes = await readAsset(path, AbortSignal.any([signal, read.signal]), selection);
    const file = new File([bytes], name);
    const job = { file, manual: true, name: avifName(name), quality };
    if (read.signal.aborted || performance.now() >= deadline) return "timeout" as const;
    signal.throwIfAborted();
    const [result] = await runWorker([job], signal, deadline);
    return result instanceof File ? { file, candidate: result } : result!;
  } catch (error) {
    if (read.signal.aborted) return "timeout" as const;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function conversionActions(bus: EventBus, usage: UsageService, options: () => AvifOptions, host: Host) {
  const lifetime = new AbortController();
  let disposed = false;
  let button: HTMLElement | undefined;
  let menuVersion = 0;
  const enabled = () => !disposed && options().manual && window.siyuan.config?.readonly === false && !window.siyuan.isPublish;

  function canUpload(folder: string, signal: AbortSignal) {
    return inspectUploadFolder(folder, signal).catch(() => false);
  }

  async function upload(file: File, folder: string, signal: AbortSignal) {
    const form = new FormData() as APIFormData<UploadAssetRequestInput>;
    form.append("assetsDirPath", folder);
    form.append("file[]", file);
    const response = await host.fetchSyncPost("/api/asset/upload", form, undefined, false, signal);
    if (response.code !== 0) throw new Error("Upload failed");
    return response.data;
  }

  async function relink(mappings: AssetRelinkMappingInput[], dryRun: boolean, signal: AbortSignal) {
    const response = await host.fetchSyncPost("/api/asset/relinkAsset", { mappings, dryRun }, undefined, false, signal);
    if (response.code !== 0) throw new Error("Relink failed");
    return response.data;
  }

  function action(selection: Selection) {
    const label = t("转换为 AVIF", "Convert to AVIF");
    const { path } = selection;
    const current = () => enabled() && selection.current();
    async function confirmed() {
      if (!current()) {
        if (!disposed) host.showMessage(t("图片或编辑状态已变化，未转换", "The image or editor state changed. Conversion canceled."));
        return;
      }
      const { q, notice } = options();
      const started = await usage.withConversion(async (signal, touched) => {
        const deadline = performance.now() + manualDuration;
        let progress: string | undefined;
        const timer = notice === "errors" ? undefined : setTimeout(() => {
          progress = host.showMessage(t("正在转换为 AVIF…", "Converting to AVIF…"), -1);
        }, 1000);
        function stopProgress() {
          clearTimeout(timer);
          if (progress) host.hideMessage(progress);
        }
        signal.addEventListener("abort", stopProgress, { once: true });
        const result = await replace({ ...selection, current: () => !signal.aborted && current() }, {
          touched,
          convert: () => convert(path, signal, deadline, q, selection),
          canUpload: folder => canUpload(folder, signal),
          upload: (file, folder) => upload(file, folder, signal),
          async matches(asset, file) {
            const bytes = await readAsset(asset, signal, asset === path ? selection : undefined);
            if (bytes.length !== file.size) return false;
            const expected = new Uint8Array(await file.arrayBuffer());
            return bytes.every((value, index) => value === expected[index]);
          },
          relink(destination, dryRun) {
            const mappings = [{ oldPath: requestPath(path)!, newPath: requestPath(destination)! }];
            return relink(mappings, dryRun, signal);
          },
        }, notice);
        clearTimeout(timer);
        signal.removeEventListener("abort", stopProgress);
        if (signal.aborted) return;
        if (result) host.showMessage(result.text, 6000, result.error ? "error" : "info", progress);
        else if (progress) host.hideMessage(progress);
      });
      if (!started && !disposed) host.showMessage(t("请先完成当前资源检查、迁移或转换", "Finish the current check, migration or conversion first."));
    }
    return {
      label,
      click() {
        if (!current()) return;
        const message = t("将有损压缩此图片。若文件变小，将上传 AVIF 并替换整个工作空间内符合条件的引用。保留原图。若替换失败，可能留下未使用的 AVIF。是否继续？",
          "Compress this image with lossy AVIF? If smaller, the AVIF will be uploaded and eligible references across the workspace will be updated. The original stays. An unused AVIF may remain if the update fails.");
        const escaped = path.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        host.confirm(label, "<p>" + escaped + "</p>" + message, () => { void confirmed(); });
      },
    };
  }

  function menu({ detail }: CustomEvent<ImageMenu>) {
    const version = ++menuVersion;
    if (!enabled()) return;
    const selected = selectedImage(detail);
    if (!selected) return;
    const item = action(selected);
    detail.menu.addItem({
      label: item.label,
      bind: element => { button = element; },
      click() {
        if (menuVersion !== version) return;
        menuVersion++;
        item.click();
      },
    });
  }
  const resource: ResourceAction = path => {
    if (enabled() && imagePath(path) === path) {
      return action({ path, raw: path, current: () => !usage.getSnapshot().availability?.has(path) });
    }
  };
  bus.on("open-menu-image", menu);
  return {
    resource,
    enabled,
    batch: batchConversion(usage, lifetime.signal, { enabled, options, localSize, convert, canUpload, upload, readAsset, relink }),
    stop() {
      disposed = true;
      lifetime.abort();
      bus.off("open-menu-image", menu);
      button?.remove();
    },
  };
}
