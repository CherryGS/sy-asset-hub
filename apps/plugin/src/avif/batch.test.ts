import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "../i18n";
import { UsageService } from "../usage";
import { conversionActions } from "./action";
import type { BatchState } from "./batch";
import { defaults, type Conversion, type Outcome } from "./selection";

const first = "assets/Notes/a b.png";
const encoded = "assets/Notes/a%20b.png";
const second = "assets/Notes/c.JPEG";
const third = "assets/Notes/d.webp";
const fourth = "assets/Notes/e.png";
const paths = [first, second, third, fourth];
const flush = () => vi.advanceTimersByTimeAsync(0);

function item(oldPath: string, newPath = "", updated = 0) {
  const link = { oldPath: decodeURIComponent(oldPath), type: "link", reference: oldPath, relinkable: true,
    notebook: "book", rootID: "doc", blockID: "block", avID: "", valueID: "" };
  return { oldPath, newPath, ok: true, references: [link], updated };
}

function setup(initializing = false) {
  vi.useFakeTimers();
  setLocale("en");
  const settings = { ...defaults, q: 64 };
  const config = { readonly: false };
  vi.stubGlobal("window", { siyuan: { config } });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  const files = new Map(paths.map(path => [path, new Uint8Array(100)]));
  const symlink = new Set<string>();
  const deferred = new Set<string>();
  const skippedNotebooks = ["secret"];
  const unavailableAttributeViews: { avID: string }[] = [];
  const modify = vi.fn((_phase: "lookup" | "preview" | "apply", _items: ReturnType<typeof item>[]) => {});
  const lookups: string[][] = [];
  const fetch = vi.fn(async (route: string, init: RequestInit) => {
    if (route.startsWith("/assets/")) return new Response(files.get(decodeURIComponent(route.slice(1))));
    const body = JSON.parse(String(init.body));
    const reply = (data: unknown) => Response.json({ code: 0, data });
    if (route.endsWith("/getWorkspaceInfo")) {
      if (initializing) return new Promise<Response>(resolve => init.signal!.addEventListener("abort", () => resolve(reply({}))));
      return reply({ workspaceDir: "workspace" });
    }
    if (route.endsWith("/lsNotebooks")) return reply({ notebooks: [
      { id: "book", name: "Notes", closed: true, encrypted: false },
      { id: "secret", name: "Secret", closed: false, encrypted: true },
    ] });
    if (route.endsWith("/readDir")) {
      const folder = body.path.slice(6);
      const prefix = folder ? folder + "/" : "";
      const entries = new Map();
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...rest] = path.slice(prefix.length).split("/");
        entries.set(name, { name, isDir: !!rest.length, isSymlink: symlink.has(prefix + name) });
      }
      return reply([...entries.values()]);
    }
    if (route.endsWith("/statAsset")) return reply({ size: files.get(body.path)?.length, downloaded: !deferred.has(body.path) });
    if (route.endsWith("/findAssetReferences")) {
      lookups.push(body.paths);
      const items = body.paths.map((path: string) => item(path));
      modify("lookup", items);
      return reply({ items: items.reverse(), dryRun: true, skippedNotebooks, unavailableAttributeViews });
    }
    throw new Error(route);
  });
  vi.stubGlobal("fetch", fetch);
  const candidate = new Uint8Array(80);
  const encode = vi.fn((job: Conversion): Outcome | undefined => new File([candidate], job.name, { type: "image/avif" }));
  const terminate = vi.fn();
  vi.stubGlobal("Worker", class {
    onmessage!: (event: { data: Outcome }) => void;
    postMessage(job: Conversion) {
      const data = encode(job);
      if (data) queueMicrotask(() => this.onmessage({ data }));
    }
    terminate = terminate;
  });
  const folders: FormDataEntryValue[] = [];
  const uploads: string[] = [];
  const upload = vi.fn((name: string) => {
    const path = "assets/real-" + uploads.length + ".avif";
    files.set(path, candidate.slice());
    return { succFiles: [{ index: 0, name, path }], succMap: { [name]: path } };
  });
  const relinks: { dryRun: boolean; mappings: { oldPath: string; newPath: string }[] }[] = [];
  const write = vi.fn(async (route: string, body: FormData | typeof relinks[number]) => {
    if (body instanceof FormData && route.endsWith("/upload")) {
      const name = (body.get("file[]") as File).name;
      folders.push(body.get("assetsDirPath")!);
      uploads.push(name);
      return { code: 0, data: upload(name) };
    }
    if (body instanceof FormData || !route.endsWith("/relinkAsset")) throw new Error(route);
    relinks.push(body);
    const { mappings, dryRun } = body;
    const items = mappings.map(({ oldPath, newPath }) => item(oldPath, newPath, dryRun ? 0 : 1));
    modify(dryRun ? "preview" : "apply", items);
    return { code: 0, data: { dryRun, items: items.reverse(), skippedNotebooks, unavailableAttributeViews } };
  });
  const usage = new UsageService();
  const showMessage = vi.fn();
  const actions = conversionActions({ on: vi.fn(), off: vi.fn(), once: vi.fn(), emit: vi.fn() }, usage, () => settings,
    { confirm: vi.fn(), showMessage, hideMessage: vi.fn(), fetchSyncPost: write as unknown as typeof import("siyuan").fetchSyncPost });
  const states: BatchState[] = [];
  const state = () => states.at(-1)!;
  const start = (input = paths) => actions.batch(input, snapshot => states.push(snapshot));
  async function run(input = paths) {
    const session = start(input);
    await flush();
    expect(state().phase).toBe("review");
    session.confirm();
    session.confirm();
    await flush();
    return session;
  }
  return { usage, actions, settings, config, files, symlink, deferred, lookups, modify, skippedNotebooks,
    unavailableAttributeViews, folders, uploads, upload, relinks, write, encode, terminate, showMessage, start, run, state };
}

afterEach(() => {
  setLocale("zh-CN");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("freezes distinct paths and quality, confirms once and verifies bulk mappings by identity", async () => {
  const f = setup();
  f.skippedNotebooks.push("offline");
  f.unavailableAttributeViews.push({ avID: "db-2" });
  f.modify.mockImplementation((phase, items) => {
    const [a, b, c, d] = items;
    a.references.push(a.references[0]);
    const cell = { ...b.references[0], type: "av-asset", avID: "db", valueID: "cell" };
    b.references = [cell, cell];
    if (phase === "lookup") {
      if (f.lookups.length === 2) c.references = [];
      if (d) d.references[0].type = "ocr";
    }
  });
  const input = [first, second, first, third, fourth];
  const session = f.start(input);
  input.length = 0;
  await flush();
  const review = f.state();
  expect(review.rows.map(row => row.path)).toEqual(paths);
  expect(review.rows.map(row => row.status)).toEqual(["ready", "ready", "ready", "skipped"]);
  expect(review.rows[0].message).toContain("≥2");
  expect(review.rows[1].message).toContain("≥1");
  expect(review.rows[3].message).toContain("Incomplete");
  expect(review.warnings?.join()).toMatch(/Secret.*offline.*db-2/);
  expect(f.encode).not.toHaveBeenCalled();
  expect(f.write).not.toHaveBeenCalled();
  f.settings.q = 42;
  session.confirm();
  session.confirm();
  await flush();
  expect(f.lookups).toEqual([[encoded, second, third, fourth], [encoded, second, third]]);
  expect(f.encode.mock.calls.map(([job]) => job.quality)).toEqual([64, 64]);
  expect(f.uploads).toEqual(["a b.avif", "c.avif"]);
  const mappings = [{ oldPath: encoded, newPath: "assets/real-1.avif" }, { oldPath: second, newPath: "assets/real-2.avif" }];
  expect(f.relinks).toEqual([{ mappings, dryRun: true }, { mappings, dryRun: false }]);
  expect(f.state().rows.map(row => row.status)).toEqual(["success", "success", "skipped", "skipped"]);
  expect(f.state().rows[0].message).toContain("References updated: 2");
  expect(f.state().rows[1].message).toContain("References updated: 1");
  expect(review.rows[0]).toMatchObject({ status: "ready" });
  expect(review.rows[0].destination).toBeUndefined();
  expect(f.usage.getSnapshot()).toMatchObject({ converting: false, revision: 1 });
  expect(f.showMessage).not.toHaveBeenCalled();
});

it("excludes unsafe or nonlocal files, distinguishes a complete zero and never uploads bookkeeping alone", async () => {
  const f = setup();
  f.symlink.add(second);
  f.deferred.add(third);
  f.files.set(encoded, new Uint8Array(100));
  f.modify.mockImplementation((_, [only]) => { only.references[0].type = "annotation-file"; });
  f.start([...paths, "assets/a.gif", "assets/gone.png", "assets/../c.png"]);
  await flush();
  expect(f.lookups).toEqual([[fourth]]);
  expect(f.state().phase).toBe("done");
  expect(f.state().rows.every(row => row.status === "skipped")).toBe(true);
  expect(f.state().rows[3].message).toContain("No eligible direct");
  expect(f.state().rows[4].message).toContain("Unsupported extension");
  expect(f.state().rows[6].message).toContain("ambiguous");
  expect(f.write).not.toHaveBeenCalled();
  expect(f.encode).not.toHaveBeenCalled();
});

it("reports a failed workspace check without treating the files as unreferenced", async () => {
  const f = setup();
  f.modify.mockImplementationOnce(() => { throw new Error("lost scan"); });
  f.start();
  await flush();
  expect(f.state().rows.every(row => row.status === "failed")).toBe(true);
  expect(f.write).not.toHaveBeenCalled();
  expect(f.usage.getSnapshot().converting).toBe(false);
});

it("rejects duplicate, failed and misdirected evidence without blocking unrelated files", async () => {
  const f = setup();
  f.modify.mockImplementationOnce((_, items) => {
    items.push(items[0]);
    items[1].ok = false;
    items[2].references[0].reference = second;
  });
  await f.run();
  expect(f.state().rows.map(row => row.status)).toEqual(["failed", "failed", "failed", "success"]);
  expect(f.uploads).toEqual(["e.avif"]);
});

it.each(["source", "target", "metadata", "wrong destination", "wrong reference"])("drops a changed mapping after dry run · %s", async kind => {
  const f = setup();
  f.modify.mockImplementation((phase, [a]) => {
    if (phase !== "preview") return;
    if (kind === "source") f.files.get(first)!.fill(1);
    if (kind === "target") f.files.get(a.newPath)!.fill(1);
    if (kind === "metadata") a.references[0].type = "ocr";
    if (kind === "wrong destination") a.newPath = "assets/other.avif";
    if (kind === "wrong reference") a.references[0].oldPath = second;
  });
  await f.run([first, second]);
  expect(f.relinks[1].mappings.map(row => row.oldPath)).toEqual([second]);
  expect(f.state().rows[0].message).toContain("unused");
  expect(f.state().rows[1].status).toBe("success");
});

it.each(["upload", "bad upload", "apply", "missing update"])("stops and refreshes after uncertainty · %s", async kind => {
  const f = setup();
  f.upload.mockImplementationOnce(name => {
    if (kind === "upload") throw new Error("lost reply");
    const path = kind === "bad upload" ? "assets/../bad.avif" : "assets/valid.avif";
    f.files.set(path, new Uint8Array(80));
    return { succFiles: [{ index: 0, name, path }], succMap: { [name]: path } };
  });
  f.modify.mockImplementation((phase, [a]) => {
    if (phase !== "apply") return;
    if (kind === "apply") throw new Error("lost reply");
    a.updated = 0;
  });
  await f.run([first, second]);
  const early = kind.includes("upload");
  expect(f.write).toHaveBeenCalledTimes(early ? 1 : 4);
  expect(f.state().rows[0]).toMatchObject({ status: "uncertain" });
  expect(f.state().rows[1].status).toBe(early ? "skipped" : kind === "apply" ? "uncertain" : "success");
  expect(f.usage.getSnapshot()).toMatchObject({ converting: false, revision: 1 });
});

it("times out one worker and continues after independent size and decoding failures", async () => {
  const f = setup();
  f.encode.mockReturnValueOnce(undefined).mockReturnValueOnce("insufficient").mockReturnValueOnce("failed");
  await f.run();
  expect(f.uploads).toEqual([]);
  await vi.advanceTimersByTimeAsync(30001);
  expect(f.terminate).toHaveBeenCalledTimes(4);
  expect(f.uploads).toEqual(["e.avif"]);
  expect(f.state().rows.map(row => row.status)).toEqual(["failed", "skipped", "failed", "success"]);
});

it("releases the conversion lock on dismissal even while workspace identity is pending", async () => {
  const f = setup(true);
  const session = f.start();
  await flush();
  expect(f.usage.getSnapshot().converting).toBe(true);
  session.cancel();
  await flush();
  expect(f.usage.getSnapshot().converting).toBe(false);
  expect(f.lookups).toEqual([]);
  f.usage.dispose();
});

it("holds the shared lock through review and releases on dismissal without writes", async () => {
  const f = setup();
  const session = f.start();
  await flush();
  expect(f.usage.getSnapshot().converting).toBe(true);
  const denied = vi.fn();
  f.actions.batch(paths, denied);
  await flush();
  expect(denied).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "done", message: expect.stringContaining("Finish") }));
  session.cancel();
  session.confirm();
  await flush();
  expect(f.write).not.toHaveBeenCalled();
  expect(f.usage.getSnapshot().converting).toBe(false);
});

it.each(["disabled", "read-only", "unload", "dismiss", "read-only after upload"])("prevents later writes on %s", async kind => {
  const f = setup();
  if (kind === "disabled") f.settings.manual = false;
  if (kind === "read-only") f.config.readonly = true;
  if (kind === "unload" || kind === "dismiss") f.encode.mockReturnValueOnce(undefined);
  if (kind === "read-only after upload") f.modify.mockImplementation(phase => {
    if (phase === "preview") f.config.readonly = true;
  });
  const session = f.start();
  await flush();
  session.confirm();
  await flush();
  if (kind === "unload") f.actions.stop();
  if (kind === "dismiss") session.cancel();
  await flush();
  if (kind === "unload" || kind === "dismiss") expect(f.terminate).toHaveBeenCalledOnce();
  if (kind === "read-only after upload") expect(f.relinks.map(call => call.dryRun)).toEqual([true]);
  else expect(f.write).not.toHaveBeenCalled();
  expect(f.usage.getSnapshot().converting).toBe(false);
});

it("directs each new AVIF to its original directory or the root source's ID month", async () => {
  const f = setup();
  const mixed = [
    "assets/项目 资料/Screenshots/示例.png",
    "assets/2020/11/other-20251231003001-abcdefg.webp",
    "assets/root-20240229000000-abcdefg.png",
    "assets/20210131070809-1234567.jpeg",
    "assets/bad-20230229000000-abcdefg.png",
    "assets/no-id.png",
  ];
  for (const path of mixed) f.files.set(path, new Uint8Array(100));
  await f.run(mixed);
  expect(f.folders).toEqual(["assets/项目 资料/Screenshots", "assets/2020/11", "assets/2024/02", "assets/2021/01"]);
  expect(f.state().rows.map(row => row.status)).toEqual(["success", "success", "success", "success", "skipped", "skipped"]);
  expect(f.state().rows[5].message).toContain("SiYuan ID");
  expect(f.relinks[1].mappings[2].newPath).toBe("assets/real-3.avif");
});

it("never falls back to a root upload when the monthly folder cannot be trusted", async () => {
  const f = setup();
  const path = "assets/diagram-20240201112233-abc1234.png";
  f.files.set(path, new Uint8Array(100));
  f.files.set("assets/2024/02/file.txt", new Uint8Array(8));
  f.symlink.add("assets/2024/02");
  await f.run([path, second]);
  expect(f.folders).toEqual(["assets/Notes"]);
  expect(f.state().rows.map(row => row.status)).toEqual(["skipped", "success"]);
  expect(f.state().rows[0].message).toContain("folder");
});
