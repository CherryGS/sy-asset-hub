import type { AssetReferencesData, AssetRelinkItemResult } from "siyuan";
import type { Notebook } from "../usage";
import { interpretBatch, requestPath } from "../usageEvidence";
import { t as usageText } from "../usageMessages";
import { verifiedReferences } from "./manual";

type Mapping = { path: string; destination?: string };

export function mapping({ path, destination }: Mapping) {
  return { oldPath: requestPath(path)!, newPath: destination ? requestPath(destination)! : "" };
}

// Match by the echoed request paths, never by position. The kernel returns
// decoded paths on reference rows and one row per known database embedding.
export function batchEvidence(rows: Mapping[], data: AssetReferencesData, books: Map<string, Notebook> | undefined,
  dryRun: boolean, warnings: Set<string>) {
  const results = new Map<string, { count: number; complete: boolean }>();
  if (data?.dryRun !== dryRun || !Array.isArray(data.items)) return results;
  const items = new Map<string, AssetRelinkItemResult | undefined>();
  for (const item of data.items) {
    if (item?.oldPath) items.set(item.oldPath, items.has(item.oldPath) ? undefined : item);
  }
  const observations = interpretBatch(rows.map(row => row.path), { code: 0, data }, books, Date.now());
  for (const [index, observation] of observations.entries()) {
    const { path, notes, values, excluded, issues, complete } = observation;
    if (excluded.length) warnings.add(usageText("excluded", { names: excluded.join(usageText("separator")) }));
    issues.forEach(issue => warnings.add(issue));

    const { oldPath, newPath } = mapping(rows[index]);
    const item = items.get(oldPath);
    if (!verifiedReferences(item, path, newPath, dryRun)) continue;
    results.set(path, { count: notes.length + values.length, complete });
  }
  return results;
}
