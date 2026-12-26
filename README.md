# Asset Hub for SiYuan

[简体中文](README_zh_CN.md)

Open **Asset Hub** from the top-right folder button or the command palette. Browse files under the workspace’s `data/assets/` tree, search by filename or referring document, and hover over a file icon to preview it.

On Windows with SiYuan Desktop 3.9.1, Asset Hub automatically reads directories, local file metadata and file contents for comparisons directly from disk when it can verify the local workspace. Otherwise it uses the SiYuan API. SiYuan still handles cloud availability, references and all writes.

## Checks

- Look up references for the current file, a selection or the whole collection. Full checks examine saved documents, title images and database values, including closed ordinary notebooks. Encrypted notebooks are excluded.
- Check for missing files on demand. A quick check uses open notebooks. A full check also looks for paths in closed ordinary notebooks and databases.
- Check for duplicates to compare local files by content. Each copy retains its own path and reference count. A filter keeps the whole matching group visible. Only matching copies participate in batch selection. Duplicate results last for the plugin session.

A zero count only describes direct references in the checked sources. SiYuan may still use a file internally. Checks do not delete, merge or rewrite assets.

On SiYuan 3.9.1, eligible new editor uploads are organized under `assets/YYYY/MM/`. SiYuan can reuse existing files. When automatic placement is unavailable, the native upload continues.

## Migrate existing attachments

Migration currently supports SiYuan 3.9.1. Right-click a file in any view and choose **按月迁移此文件** to preview just that file, even when several files are selected.

For a bulk preview, choose **迁移全部** in SiYuan’s plugin settings. By default this checks files directly under `data/assets/`, regardless of list filters. Enable **包含子文件夹** to include daily folders and manually organized subfolders.

When the preview includes eligible files in subfolders, **清理空目录** (clean up empty folders) is checked by default. After backing up the originals, Asset Hub moves folders emptied by this migration, including manual folders and newly empty parents, into `empty-folders/` in the local backup. Clear this option to leave them in place. The assets root, nonempty folders and unrelated empty folders stay in place.

Cleanup works from the deepest folders up. If new content arrives during a confirmed move, Asset Hub attempts to restore each affected folder only when its original path is safe and vacant. A warning stops subsequent groups. Check every pair of paths in the results and the records under `progress/`.

Review the proposed paths before confirming. Migration preserves filenames and uses the year and month of a valid trailing SiYuan ID for `assets/YYYY/MM/`. Files already at their destination are counted separately before checking references. The preview explains skips such as missing or invalid IDs, destination conflicts, incomplete checks and associated OCR or annotation data.

Finish syncing, pause editing and synchronization on other devices, and check available disk space before confirming. Encrypted notebooks, external software and links inside attachments may still depend on the old paths. Files with zero confirmed references require individual opt-in.

After placing copies, Asset Hub checks paths, metadata and sizes before SiYuan’s read-only reference preflight. It compares each copy byte for byte with its original before rewriting references and again before backing up the original.

Placement and backup run in groups of up to 16 files. SiYuan rewrites references for all verified files in one request. **停止迁移** stops new migration requests and waits for work already submitted, which may include a file group, the entire rewrite or up to four folder moves at the same depth. Checks, safe folder recovery and progress recording can continue. Stopping cannot undo submitted changes.

Migration rewrites references. Once verified, originals move to `asset-hub-backups/` at the workspace root alongside a recovery manifest. **Backups stay on the device running the kernel, outside SiYuan’s built-in sync, and require roughly one additional copy of the selected files.** New paths, reference updates and removal of old paths participate in normal sync. After an interruption, inspect the manifest, both paths and SiYuan history. Copying an original back alone does not restore its references.

Each run has a separate directory. See `manifest.json` for planned paths, `progress/` for execution records and `originals/` for backed-up files. Larger runs use numbered subfolders. Follow the `backup` path for each file in the manifest and read progress files in numerical order across subfolders. Stopping can leave copies under `stage/` or in dated folders. Check which paths are in use before handling those copies.

In `progress/`, a `before-backup` record lists the planned source paths in `paths`. Its `backup-result` record lists individual outcomes in `results`. Single-file records use `path` and `result`. If a result is missing or uncertain, check the original and backup locations in the manifest.

For folder cleanup, `before-folder` lists planned `source` and `backup` pairs in `folders`. The `folder-result` record lists statuses and warnings in `folders`. Single entries use `source` and `backup` directly before the move and `folder` in the result.

### Migration reports

After confirming the final record, Asset Hub attempts to save a Chinese UTF-8 Markdown report in `asset-hub-backups/<batch>/report.md`, including for stopped or failed runs. An error saving the report leaves the migration result unchanged. Choose **查看报告** to read it as plain text or **复制报告路径** to copy its path from the result or **迁移历史** in plugin settings. A verified local desktop can open the backup directory. On other clients, copy the directory path and use it on the kernel host.

For a missing report, choose **重建报告** in history. Reconstruction uses the manifest and surviving progress records, including older daily layouts. Missing evidence stays unknown. Preparing a rewrite does not establish submission, and an intermediate `stopped` does not prove cancellation. For incomplete records, first verify the migration has stopped on every client. There is no cross-client lock. Later changes are absent from the snapshot. The plugin never replaces a report, reruns the migration or checks current assets during reconstruction.

**Check paths and filenames before sharing.** Sharing is up to you. Asset Hub does not send the report to an assistant.

## Local installation

Extract `package.zip` into `data/plugins/sy-asset-hub/` under the workspace. Check that `plugin.json` and `index.js` are directly inside that directory. Reload SiYuan and enable Asset Hub in plugin settings. The plugin targets the desktop app and desktop web interface.
