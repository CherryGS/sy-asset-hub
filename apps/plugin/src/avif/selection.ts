export const batchDuration = 3000;
const avifType = "image/avif";

export interface AvifOptions {
  paste: boolean;
  picker: boolean;
  manual: boolean;
  q: number;
  save: number;
  min: number;
  notice: "detailed" | "compact" | "errors";
}

export const defaults: AvifOptions = { paste: false, picker: false, manual: true, q: 50, save: 10, min: 0, notice: "detailed" };

interface Request {
  source: string;
  target: string;
  input: { kind: "files"; files: File[] } | { kind: "local-files" };
  allowedInputKinds?: string[];
  requiredFileCount?: number;
}

export interface Conversion {
  file: File;
  name: string;
  manual?: boolean;
  quality?: number;
  minimumSaving?: number;
}

export type Outcome = File | "unsupported" | "unknown" | "skipped" | "insufficient" | "failed" | "unavailable" | "timeout";

export function avifName(filename: string) {
  const dot = filename.lastIndexOf(".");
  return (dot < 0 ? filename : filename.slice(0, dot)) + ".avif";
}

export function planUpload(request: Request, accept: string | undefined, options: AvifOptions, mobile: boolean) {
  const { input, source, target, allowedInputKinds, requiredFileCount } = request;
  // iOS supplies a fixed count for Live Photos but no pairing metadata.
  const enabled = source === "paste" ? options.paste :
    mobile && source === "file-picker" && options.picker && !(requiredFileCount && requiredFileCount > 1);
  if (!enabled || target !== "editor" || input.kind !== "files" ||
      (allowedInputKinds && !allowedInputKinds.includes("files")) ||
      (requiredFileCount !== undefined && requiredFileCount !== input.files.length)) return;

  const accepts = uploadFilter(accept);
  const files = input.files.slice();
  const jobs: (Conversion & { index: number })[] = [];
  const outcomes: Outcome[] = [];
  files.forEach((file, index) => {
    if (!file.name || !accepts(file.name, file.type)) return;
    const name = avifName(file.name);
    if (!accepts(name, avifType)) return;
    if (file.size < options.min * 1024) outcomes[index] = "skipped";
    else jobs.push({ file, name, index, quality: options.q, minimumSaving: options.save });
  });
  if (jobs.length || outcomes.length) return { files, jobs, outcomes };
}

export function candidateFile(bytes: Uint8Array, { file, name, manual, minimumSaving = defaults.save }: Conversion) {
  if (!bytes.length || bytes.length >= file.size ||
      (!manual && 100 * bytes.length > (100 - minimumSaving) * file.size)) return;
  return new File([new Uint8Array(bytes)], name, { type: avifType });
}

// SiYuan 3.9.1 validateFile compares extensions case-insensitively, but
// compares only the part before '/' for every non-extension entry.
function uploadFilter(accept = "") {
  const rules = accept.split(",").map(rule => rule.trim());
  return (name: string, type: string) => {
    const dot = name.lastIndexOf(".");
    const extension = dot === -1 ? "" : name.slice(dot).toLowerCase();
    return !accept || rules.some(rule => rule.startsWith(".")
      ? extension === rule.toLowerCase()
      : type.split("/")[0] === rule.split("/")[0]);
  };
}
