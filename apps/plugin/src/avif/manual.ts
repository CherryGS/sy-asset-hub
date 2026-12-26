import type { AssetReferencesData, AssetRelinkItemResult, AssetUploadData } from "siyuan";
import { assetMonth } from "../assetMonth";
import { reference } from "../reference";
import { matches, noteTypes, requestPath } from "../usageEvidence";
import { t, savings, type Notice } from "./results";
import type { AvifOptions, Outcome } from "./selection";

export const manualDuration = 30_000;
export const imageExtension = /\.(?:png|jpe?g|jpe|jfif|pjp|pjpeg|webp)$/i;

export function imagePath(raw: string) {
  const asset = reference(raw);
  if (asset && !asset.box && requestPath(asset.decoded) && !asset.decoded.includes("%") &&
      imageExtension.test(asset.decoded)) return asset.decoded;
}

// The worker receives a basename only. Use the original managed path for
// placement, before the kernel assigns the converted file a new ID.
export function conversionFolder(path: string) {
  if (imagePath(path) !== path) return;
  const parent = path.slice(0, path.lastIndexOf("/"));
  if (parent !== "assets") return parent;
  const month = assetMonth(path.slice(parent.length + 1));
  if (typeof month !== "string") return month.folder;
}

export const missingMonth = () => t("根目录原图没有有效的思源 ID，无法确定归档月份，已跳过",
  "Skipped a root image without a valid SiYuan ID. Its filing month is unknown.");
export const invalidFolder = () => t("无法确认 AVIF 保存目录，已跳过", "Skipped because the AVIF folder could not be verified.");

export interface Target {
  path: string;
  editor?: { notebook: string; rootID: string; blockID: string };
  current(): boolean;
}

export interface Operations {
  convert(): Promise<{ file: File; candidate: File } | Exclude<Outcome, File>>;
  canUpload(folder: string): Promise<boolean>;
  upload(file: File, folder: string): Promise<AssetUploadData>;
  touched: Set<string>;
  matches(path: string, file: File): Promise<boolean>;
  relink(destination: string, dryRun: boolean): Promise<AssetReferencesData>;
}

export function destination(data: AssetUploadData, name: string) {
  const upload = data.succFiles?.[0];
  if (data.errFiles?.length || data.failedFiles?.length || data.succFiles?.length !== 1 ||
      upload?.index !== 0 || upload.name !== name || !data.succMap ||
      Object.keys(data.succMap).length !== 1 || data.succMap[name] !== upload.path) return;
  const asset = reference(upload.path);
  const path = asset?.decoded;
  if (asset && !asset.box && path && requestPath(path) && !path.includes("%") && /\.avif$/i.test(path)) return path;
}

export function verifiedReferences(item: AssetRelinkItemResult | undefined, source: string, newPath: string, dryRun: boolean) {
  // The batch form reports per-mapping preflight failures. Updated counts
  // file writes, including bookkeeping, rather than reference locations.
  if (item?.ok !== true || item.reason ||
      item.oldPath !== requestPath(source) || item.newPath !== newPath ||
      !Array.isArray(item.references) || item.references.some(ref =>
        ref?.oldPath !== source || ref.relinkable !== true || ref.reason || !ref.type) ||
      (!dryRun && (!Number.isSafeInteger(item.updated) || item.updated < 1))) return;
  const inventory = new Set([source]);
  const references = item.references.filter(ref => ref.type !== "ocr" && ref.type !== "annotation-file");
  if (references.some(ref => !matches(source, ref, inventory) ||
    !(noteTypes.has(ref.type) ? ref.notebook && ref.rootID :
      (ref.type === "av-asset" || ref.type === "av-url") && ref.avID && ref.valueID))) return;
  return references;
}

function references(data: AssetReferencesData, target: Target, path: string, dryRun: boolean) {
  if (data.dryRun !== dryRun || data.items?.length !== 1) return;
  const references = verifiedReferences(data.items[0], target.path, requestPath(path)!, dryRun);
  if (!references) return;
  const editor = target.editor;
  if (editor && !references.some(ref => ref.type === "link" && ref.notebook === editor.notebook &&
    ref.rootID === editor.rootID && ref.blockID === editor.blockID && imagePath(ref.reference) === target.path)) return 0;
  return references.length;
}

export async function replace(target: Target, operations: Operations, notice: AvifOptions["notice"]): Promise<Notice | undefined> {
  const unused = t("，可能留有未使用的 AVIF", " An unused AVIF file may remain.");
  const stale = t("图片或编辑状态已变化，未替换引用", "The image or editor state changed. No references were updated.");
  const uncertain = t(
    "无法确认引用替换结果，可能已部分替换。请先检查引用再重试",
    "Couldn’t confirm the update. Some references may have changed. Check them before retrying.",
  ) + unused;
  let failure = t("读取或转换图片失败，未替换引用", "Couldn’t read or convert the image. No references were updated.");
  try {
    if (!target.current()) return { text: stale, error: true };
    const folder = conversionFolder(target.path);
    if (!folder) return { text: missingMonth(), error: true };
    const result = await operations.convert();
    if (result === "insufficient") return { text: t("AVIF 体积未减小，保留原图", "The AVIF wasn’t smaller. Kept the original.") };
    if (result === "unsupported" || result === "unknown") {
      return { text: t("不支持此图片，保留原图", "Unsupported image. Kept the original.") };
    }
    if (result === "timeout") {
      return { text: t("转换 AVIF 超时，未替换引用", "AVIF conversion timed out. No references were updated."), error: true };
    }
    if (typeof result === "string") return { text: failure, error: true };
    const { file, candidate } = result;
    if (!await operations.canUpload(folder)) return { text: invalidFolder(), error: true };
    if (!target.current()) return { text: stale, error: true };

    failure = t("无法确认 AVIF 上传结果，未替换引用", "Couldn’t confirm the AVIF upload. No references were updated.") + unused;
    operations.touched.add(target.path);
    const path = destination(await operations.upload(candidate, folder), candidate.name);
    if (!path || path === target.path) return { text: failure, error: true };
    operations.touched.add(path);
    failure = t("引用检查失败，未替换引用", "Reference check failed. No references were updated.") + unused;
    if (!target.current()) return { text: stale + unused, error: true };
    const preview = await operations.relink(path, true);
    const count = references(preview, target, path, true);
    if (count === undefined) return { text: failure, error: true };
    if (!count) return { text: t("未找到可替换的目标引用", "No eligible reference to the selected image was found.") + unused, error: true };
    if (!target.current() || !await operations.matches(path, candidate) ||
        !await operations.matches(target.path, file) || !target.current()) return { text: stale + unused, error: true };

    // After submission the kernel can finish writes even if the response is lost.
    failure = uncertain;
    const data = await operations.relink(path, false);
    const updated = references(data, target, path, false);
    if (!updated) return { text: failure, error: true };
    const skipped = new Set([...(preview.skippedNotebooks ?? []), ...(data.skippedNotebooks ?? [])]).size;
    const unavailable = Math.max(preview.unavailableAttributeViews?.length ?? 0, data.unavailableAttributeViews?.length ?? 0);
    if (!skipped && !unavailable && notice === "errors") return;
    const compact = !skipped && !unavailable && notice === "compact";
    const reduction = compact ? "" : savings(file.size, candidate.size);
    const refs = updated === 1 ? "reference" : "references";
    let text = t(
      `AVIF 图片：${compact ? "" : reduction + "，"}已替换 ${updated} 处引用，保留原图`,
      `Updated ${updated} ${refs} to use AVIF${compact ? "" : " (" + reduction + ")"}. Kept the original.`,
    );
    if (skipped) text += t(`。已跳过 ${skipped} 个笔记本`, ` Skipped ${skipped} ${skipped === 1 ? "notebook" : "notebooks"}.`);
    if (unavailable) text += t(
      `。${unavailable} 个数据库不可用`,
      ` ${unavailable} ${unavailable === 1 ? "database was" : "databases were"} unavailable.`,
    );
    return { text };
  } catch {
    return { text: failure, error: true };
  }
}
