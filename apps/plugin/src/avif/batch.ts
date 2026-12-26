import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { AssetReferencesData, AssetRelinkMappingInput, AssetUploadData } from "siyuan";
import { bounded } from "../discovery";
import { managedFiles, reference } from "../managedFile";
import type { UsageService } from "../usage";
import { requestPath } from "../usageEvidence";
import { post, readNotebooks } from "../workspace";
import { batchEvidence, mapping } from "./batchEvidence";
import { conversionFolder, destination, imageExtension, imagePath, invalidFolder, manualDuration, missingMonth, type Operations } from "./manual";
import { savings, t } from "./results";
import type { AvifOptions } from "./selection";

export type BatchRow = {
  path: string;
  status: "checking" | "ready" | "skipped" | "running" | "success" | "failed" | "uncertain";
  message: string;
  destination?: string;
};
export type BatchState = {
  phase: "checking" | "review" | "running" | "done";
  rows: BatchRow[];
  quality: number;
  message: string;
  warnings?: string[];
  progress?: number;
};
export type BatchStart = (paths: string[], publish: (state: BatchState) => void) => { confirm(): void; cancel(): void };

interface Actions {
  enabled(): boolean;
  options(): AvifOptions;
  localSize(path: string, signal: AbortSignal): Promise<number>;
  readAsset(path: string, signal: AbortSignal): Promise<Uint8Array>;
  convert(path: string, signal: AbortSignal, deadline: number, quality: number): ReturnType<Operations["convert"]>;
  canUpload(folder: string, signal: AbortSignal): Promise<boolean>;
  upload(file: File, folder: string, signal: AbortSignal): Promise<AssetUploadData>;
  relink(mappings: AssetRelinkMappingInput[], dryRun: boolean, signal: AbortSignal): Promise<AssetReferencesData>;
}

function mark(row: BatchRow, status: BatchRow["status"], message: string) {
  row.status = status;
  row.message = message;
}

const digest = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
const unused = () => t("，可能留有未使用的 AVIF", " An unused AVIF may remain.");
const interrupted = () => t("无法确认替换结果，引用可能已部分更新", "Update unconfirmed. Some references may have changed.") + unused();

function checked(row: BatchRow, result?: { count: number; complete: boolean }) {
  const suffix = row.destination ? unused() : "";
  if (!result) {
    mark(row, "failed", t("无法核实引用或目标", "Couldn’t verify references or the target.") + suffix);
  } else if (!result.count) {
    mark(row, "skipped", (result.complete
      ? t("未找到可替换的直接引用", "No eligible direct references found.")
      : t("未查全，暂无已确认的可替换引用", "Incomplete check. No eligible references confirmed.")) + suffix);
  } else {
    const count = (result.complete ? "" : "≥") + result.count;
    mark(row, row.destination ? "running" : "ready", t(`可替换引用 ${count} 处`, `Eligible references: ${count}`));
    return true;
  }
  return false;
}

async function prepare(rows: BatchRow[], actions: Actions, usage: UsageService, signal: AbortSignal) {
  const targets = [];
  for (const row of rows) {
    if (!imageExtension.test(row.path)) {
      mark(row, "skipped", t("不支持此扩展名，仅支持 PNG、JPEG 和 WebP", "Unsupported extension. Use PNG, JPEG or WebP."));
    } else if (imagePath(row.path) !== row.path) {
      mark(row, "skipped", t("路径无效或有歧义", "Invalid or ambiguous file path."));
    } else if (!conversionFolder(row.path)) {
      mark(row, "skipped", missingMonth());
    } else targets.push(reference(requestPath(row.path)!)!);
  }
  const files = new Set((await managedFiles(targets, signal)).map(file => file.path));
  await bounded(rows, signal, async row => {
    if (row.status === "skipped") return;
    if (!files.has(row.path) || usage.getSnapshot().availability?.has(row.path)) {
      mark(row, "skipped", t("文件缺失或路径无法确认", "File missing or path ambiguous."));
      return;
    }
    try {
      await actions.localSize(row.path, signal);
    } catch {
      mark(row, "skipped", t("无法核实本地文件或文件为空", "Local file unavailable, unverified or empty."));
    }
  });
}

export function batchConversion(usage: UsageService, lifetime: AbortSignal, actions: Actions): BatchStart {
  return (paths, publish) => {
    const controller = new AbortController();
    const cancel = AbortSignal.any([controller.signal, lifetime]);
    const quality = actions.options().q;
    const rows: BatchRow[] = [...new Set(paths)].map(path => ({ path, status: "checking", message: "" }));
    const warnings = new Set<string>();
    let confirm: (() => void) | undefined;

    function show(phase: BatchState["phase"], message: string, progress?: number) {
      if (!cancel.aborted) publish({ phase, quality, rows: rows.map(row => ({ ...row })), message, warnings: [...warnings], progress });
    }

    function stop(message: string, status: "skipped" | "failed" = "skipped") {
      for (const row of rows) {
        if (row.status === "ready" || row.status === "checking" || row.status === "running") {
          mark(row, row.destination ? "failed" : status, message + (row.destination ? unused() : ""));
        }
      }
      show("done", message);
    }

    async function run(signal: AbortSignal, touched: Set<string>) {
      const writable = () => !signal.aborted && actions.enabled();
      const disabled = t("转换已停用或工作空间只读，已停止", "Conversion stopped. Disabled or workspace read-only.");
      const failed = t("引用检查失败，未替换引用", "Reference check failed. No references were updated.");
      const finished = t("处理结束，已保留原图", "Finished. Originals kept.");
      const unavailable = (row: BatchRow) => usage.getSnapshot().availability?.has(row.path);

      async function lookup(candidates: BatchRow[]) {
        if (!candidates.length) return [];
        const books = await readNotebooks(signal).catch(() => undefined);
        signal.throwIfAborted();
        const paths = candidates.map(row => requestPath(row.path)!);
        const data = await post("/api/asset/findAssetReferences", { paths }, signal);
        const results = batchEvidence(candidates, data, books, true, warnings);
        return candidates.filter(row => checked(row, results.get(row.path)));
      }

      async function execute() {
        if (!writable()) return stop(disabled);
        await prepare(rows, actions, usage, signal);
        const eligible = await lookup(rows.filter(row => row.status === "checking"));
        if (!writable()) return stop(disabled);
        if (!eligible.length) return show("done", t("没有可转换的文件，未上传", "No eligible files. Nothing uploaded."));

        // Keep the shared conversion lock until confirmation, dismissal or unload.
        await new Promise<void>(resolve => {
          function finish() {
            signal.removeEventListener("abort", finish);
            confirm = undefined;
            resolve();
          }
          confirm = finish;
          signal.addEventListener("abort", finish, { once: true });
          show("review", t("请核对可转换的文件", "Review the eligible files."));
        });
        if (!writable()) return stop(disabled);
        show("running", t("正在重新核对引用…", "Rechecking references…"), 0);
        // Editing can continue during review. Only narrow the confirmed set.
        const confirmed = await lookup(eligible);
        const uploaded = new Map<BatchRow, { source: string; output: string; reduction: string }>();
        for (const [index, row] of confirmed.entries()) {
          if (!writable()) return stop(disabled);
          const message = t(`正在转换 ${index + 1} / ${confirmed.length}`, `Converting ${index + 1} of ${confirmed.length}`);
          mark(row, "running", t("正在转换…", "Converting…"));
          show("running", message, 0.8 * index / confirmed.length);

          const result = await actions.convert(row.path, signal, performance.now() + manualDuration, quality)
            .catch(() => "failed" as const);
          if (typeof result === "string") {
            if (result === "insufficient") mark(row, "skipped", t("AVIF 体积未减小", "The AVIF wasn’t smaller."));
            else if (result === "unsupported" || result === "unknown") mark(row, "skipped", t("不支持此图片", "Unsupported image."));
            else if (result === "timeout") mark(row, "failed", t("转换超时", "Conversion timed out."));
            else mark(row, "failed", t("读取或转换失败", "Couldn’t read or convert the image."));
            continue;
          }
          // Retain only digests between sequential uploads and the bulk dry run.
          const { file, candidate } = result;
          const source = digest(new Uint8Array(await file.arrayBuffer()));
          const output = digest(new Uint8Array(await candidate.arrayBuffer()));
          const folder = conversionFolder(row.path);
          if (!folder || !await actions.canUpload(folder, signal)) {
            mark(row, "skipped", invalidFolder());
            continue;
          }
          if (!writable()) return stop(disabled);
          if (unavailable(row)) {
            mark(row, "skipped", t("源文件已不可用", "Source no longer available."));
            continue;
          }
          touched.add(row.path);
          try {
            row.destination = destination(await actions.upload(candidate, folder, signal), candidate.name);
          } catch {
            // A lost or invalid reply can still mean the kernel stored the file.
          }
          if (!row.destination) {
            mark(row, "uncertain", t("无法确认上传结果", "Upload unconfirmed.") + unused());
            return stop(t("上传结果不确定，已停止，未替换引用", "Stopped after an uncertain upload. No references were updated."));
          }
          touched.add(row.destination);
          uploaded.set(row, { source, output, reduction: savings(file.size, candidate.size) });
          mark(row, "running", t("已上传，等待核对", "Uploaded. Awaiting verification."));
        }
        if (!uploaded.size) return show("done", finished);
        if (!writable()) return stop(disabled);
        show("running", t("正在核对引用和文件内容…", "Verifying references and file contents…"), 0.8);
        const candidates = [...uploaded.keys()];
        const books = await readNotebooks(signal).catch(() => undefined);
        signal.throwIfAborted();
        const preview = await actions.relink(candidates.map(mapping), true, signal);
        const results = batchEvidence(candidates, preview, books, true, warnings);
        const ready: BatchRow[] = [];
        for (const [row, expected] of uploaded) {
          if (!writable()) return stop(disabled);
          if (!checked(row, results.get(row.path))) continue;
          try {
            if (digest(await actions.readAsset(row.destination!, signal)) === expected.output &&
                digest(await actions.readAsset(row.path, signal)) === expected.source && !unavailable(row)) {
              ready.push(row);
              continue;
            }
          } catch {
            // A missing or unreadable file disqualifies just this mapping.
          }
          mark(row, "failed", t("文件已变化或无法核实", "File changed or could not be verified.") + unused());
        }
        if (!ready.length) return show("done", finished);
        show("running", t("正在替换引用…", "Updating references…"), 0.95);
        if (!writable()) return stop(disabled);
        try {
          const data = await actions.relink(ready.map(mapping), false, signal);
          const updates = batchEvidence(ready, data, books, false, warnings);
          for (const row of ready) {
            const count = updates.get(row.path)?.count;
            if (!count) mark(row, "uncertain", interrupted());
            else mark(row, "success", t(`已替换 ${count} 处引用`, `References updated: ${count}`) + " · " + uploaded.get(row)!.reduction);
          }
        } catch {
          for (const row of ready) mark(row, "uncertain", interrupted());
        }
        show("done", ready.some(row => row.status === "uncertain") ? interrupted() : finished);
      }

      try {
        await execute();
      } catch {
        if (!signal.aborted) stop(failed, "failed");
      }
    }

    show("checking", t("正在检查文件和引用…", "Checking files and references…"));
    void usage.withConversion(run, cancel).then(started => {
      if (!started) stop(t("请先完成当前检查、迁移或转换", "Finish the current check, migration or conversion first."));
    });
    return { confirm: () => confirm?.(), cancel: () => controller.abort() };
  };
}
