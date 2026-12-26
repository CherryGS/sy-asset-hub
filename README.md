# Asset Hub for SiYuan

[简体中文](README_zh_CN.md)

Open **Asset Hub** from the top-right folder button or the command palette. Browse files under the workspace’s `data/assets/` tree, search by filename or referring document, and hover over a file icon to preview it.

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

If content arrives during a folder move, cleanup stops and Asset Hub attempts to restore the folder when the original path is safe and vacant. If a warning appears, check both paths shown in the results and the records under `progress/`.

Review the proposed paths before confirming. Migration preserves filenames and uses the year and month of a valid trailing SiYuan ID for `assets/YYYY/MM/`. Files already at their destination are counted separately before checking references. The preview explains skips such as missing or invalid IDs, destination conflicts, incomplete checks and associated OCR or annotation data.

Finish syncing, pause editing and synchronization on other devices, and check available disk space before confirming. Encrypted notebooks, external software and links inside attachments may still depend on the old paths. Files with zero confirmed references require individual opt-in.

Migration rewrites references. Once verified, originals move to `asset-hub-backups/` at the workspace root alongside a recovery manifest. **Backups stay on the device running the kernel, outside SiYuan’s built-in sync, and require roughly one additional copy of the selected files.** New paths, reference updates and removal of old paths participate in normal sync. After an interruption, inspect the manifest, both paths and SiYuan history. Copying an original back alone does not restore its references.

Each run has a separate directory. See `manifest.json` for planned paths, `progress/` for execution records and `originals/` for backed-up files. Larger runs use numbered subfolders. Follow the `backup` path for each file in the manifest and read progress files in numerical order across subfolders. Stopping can leave copies under `stage/` or in dated folders. Check which paths are in use before handling those copies.

## Local installation

Extract `package.zip` into `data/plugins/sy-asset-hub/` under the workspace. Check that `plugin.json` and `index.js` are directly inside that directory. Reload SiYuan and enable Asset Hub in plugin settings. The plugin targets the desktop app and desktop web interface.
