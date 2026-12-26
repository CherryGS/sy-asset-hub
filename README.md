# Asset Hub for SiYuan

[简体中文](README_zh_CN.md)

Open **Asset Hub** from the top-right folder button or the command palette. Browse files under the workspace’s `data/assets/` tree, search by filename or referring document, and hover over a file icon to preview it.

## Checks

- Look up references for the current file, a selection or the whole collection. Full checks examine saved documents, title images and database values, including closed ordinary notebooks. Encrypted notebooks are excluded.
- Check for missing files on demand. A quick check uses open notebooks. A full check also looks for paths in closed ordinary notebooks and databases.
- Check for duplicates to compare local files by content. Each copy retains its own path and reference count. A filter keeps the whole matching group visible. Only matching copies participate in batch selection. Duplicate results last for the plugin session.

A zero count only describes direct references in the checked sources. SiYuan may still use a file internally. Checks do not delete, merge or rewrite assets.

On SiYuan 3.9.1, eligible new editor uploads are organized under `assets/YYYY/MM/DD/`. SiYuan can reuse existing files. When automatic placement is unavailable, the native upload continues.

## Local installation

Extract `package.zip` into `data/plugins/sy-asset-hub/` under the workspace. Check that `plugin.json` and `index.js` are directly inside that directory. Reload SiYuan and enable Asset Hub in plugin settings. The plugin targets the desktop app and desktop web interface.
