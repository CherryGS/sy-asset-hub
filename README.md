# Asset Hub for SiYuan

[简体中文](README_zh_CN.md)

Open **Asset Hub** from the top-right folder button or the command palette. Browse files under the workspace’s `data/assets/` tree, search by filename or referring document, and hover over a file icon to preview it.

## Checks

- Look up references for the current file, a selection or the whole collection. Full checks examine saved documents, title images and database values, including closed ordinary notebooks. Encrypted notebooks are excluded.
- Check for missing files on demand. A quick check uses open notebooks. A full check also looks for paths in closed ordinary notebooks and databases.
- Check for duplicates to compare local files by content. Each copy retains its own path and reference count. A filter keeps the whole matching group visible. Only matching copies participate in batch selection. Duplicate results last for the plugin session.

A zero count only describes direct references in the checked sources. SiYuan may still use a file internally. Checks do not delete, merge or rewrite assets.

On SiYuan 3.9.1, eligible new editor uploads are organized under `assets/YYYY/MM/DD/`. SiYuan can reuse existing files. When automatic placement is unavailable, the native upload continues.

## Migrate existing attachments

Migration currently supports SiYuan 3.9.1. Open **迁移旧附件** in the toolbar to preview the entire `data/assets/` root, regardless of list filters. Migration preserves filenames and uses the date in the trailing SiYuan ID. It leaves files in subdirectories alone and explains skips such as invalid dates, destination conflicts, incomplete checks and associated OCR or annotation data.

Finish syncing, pause editing and synchronization on other devices, and check available disk space before confirming. Encrypted notebooks, external software and links inside attachments may still depend on the old paths. Files with zero confirmed references require individual opt-in.

Migration rewrites references. Once verified, originals move to `asset-hub-backups/` at the workspace root alongside a recovery manifest. **Backups stay on the device running the kernel, outside SiYuan’s built-in sync, and require roughly one additional copy of the selected files.** New paths, reference updates and removal of old paths participate in normal sync. After an interruption, inspect the manifest, both paths and SiYuan history. Copying an original back alone does not restore its references.

Each run has a separate directory. See `manifest.json` for planned paths, `progress/` for execution records and `originals/` for backed-up files. Larger runs use numbered subfolders. Follow the `backup` path for each file in the manifest and read progress files in numerical order across subfolders. Stopping can leave copies under `stage/` or in dated folders. Check which paths are in use before handling those copies.

## Local installation

Extract `package.zip` into `data/plugins/sy-asset-hub/` under the workspace. Check that `plugin.json` and `index.js` are directly inside that directory. Reload SiYuan and enable Asset Hub in plugin settings. The plugin targets the desktop app and desktop web interface.
