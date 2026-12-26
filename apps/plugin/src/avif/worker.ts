import workerPath from "./convert.worker.ts?worker&url";
import type { Conversion, Outcome } from "./selection";

// SiYuan evaluates the main bundle as CommonJS outside the plugin directory.
const url = "/plugins/sy-asset-hub" + workerPath;

// Each request gets one worker. Keep the deadline on the editor thread
// so synchronous WebAssembly cannot delay fallback or another request.
export function runWorker(jobs: Conversion[], signal: AbortSignal, deadline: number) {
  return new Promise<Outcome[]>(resolve => {
    const results: Outcome[] = [];
    let worker: Worker | undefined;
    let done = false;
    const timer = setTimeout(() => finish("timeout"), Math.max(0, deadline - performance.now()));
    const stop = () => finish("unavailable");
    signal.addEventListener("abort", stop);

    function finish(missing: "timeout" | "unavailable") {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      worker?.terminate();
      while (results.length < jobs.length) results.push(missing);
      resolve(results);
    }

    function next() {
      if (signal.aborted || results.length === jobs.length) return stop();
      if (performance.now() >= deadline) return finish("timeout");
      try {
        worker!.postMessage(jobs[results.length]);
      } catch {
        stop();
      }
    }

    try {
      worker = new Worker(url);
      worker.onerror = worker.onmessageerror = stop;
      worker.onmessage = ({ data }: MessageEvent<Outcome>) => {
        if (done) return;
        if (signal.aborted) return stop();
        if (performance.now() >= deadline) return finish("timeout");
        results.push(data);
        next();
      };
      next();
    } catch {
      stop();
    }
  });
}
