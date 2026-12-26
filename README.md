# Asset Hub for SiYuan

> **Enabling Asset Hub changes where new attachments are saved, even when its tab is closed.**
>
> In SiYuan 3.9.1, Asset Hub tries to save files you paste, drop or select in the editor under `data/assets/YYYY/MM/` for the current month, for example `data/assets/2026/12/`. If this is unavailable, SiYuan uploads the files as usual. Existing attachments stay in place, including files that SiYuan reuses.

[简体中文](README_zh_CN.md)

Use a dedicated SiYuan tab to browse attachments, find their references, check for missing or duplicate files, and organize older files by month. Asset Hub covers the workspace’s `data/assets/` folder and its subfolders. Notebook-local assets and external links are outside its scope.

Thanks to Quincy Zou for [Assets Manager (siyuan-assets-manager)](https://github.com/famotime/siyuan-assets-manager), a SiYuan community plugin that inspired the design of several Asset Hub features.

## Install and open

1. Extract `package.zip` into `data/plugins/sy-asset-hub/` in your workspace. Check that the folder directly contains `plugin.json` and `index.js`.
2. Reload SiYuan and enable **Asset Hub** in the list of installed plugins.
3. Click the folder icon at the top right or search for **Asset Hub** in the command palette.

Asset Hub runs in the desktop app and desktop web interface. **Automatic monthly filing, migration and migration history currently require SiYuan 3.9.1.** On Windows desktop 3.9.1, Asset Hub reads local directories and files directly when it can verify the local workspace. Otherwise it uses the SiYuan API.

The controls inside the tab are in Chinese. The labels below match the interface.

## Browse and reuse files

| View | How to use it |
| --- | --- |
| 全部 · All | Search by filename, path or referring document name. Click a column heading to sort. |
| 文件夹 · Folders | Browse by storage location. Right-click a folder and choose **复制目录路径** to copy the path. |
| 文档 · Documents | Expand a document to see its attachments. A file can appear under several documents. |
| 重复 · Duplicates | Run **检查 → 检查重复文件** first, then compare copies with identical content. |

In any view, open **筛选** to filter by file status, type, extension, size, modification date, folder, reference status, source or notebook. For example, paste `assets/2026` into **存放目录** and select **包含子目录** to include every month under that folder.

- **Preview a file.** Hover over its icon to preview supported local images, PDFs, audio, video or text excerpts. Right-click and choose **属性** to see file details.
- **Insert an existing file into a note.** Select a file, press `Ctrl+C` or choose **复制为资源引用**, then paste into the editor. Hold `Ctrl` or `⌘` while clicking to select several files. To insert a plain link even for an image, choose **复制 Markdown 链接**.
- **Start from a note.** Right-click an image or attachment link in the editor. Under **资源中心**, choose **定位文件** to locate it, **属性** for details, or **查询此文件的引用** to find its references.

## Find references

Select one or more files and click **查询引用** in the right pane. Use **引用线索** on the toolbar to reopen the pane. Alternatively, open **检查** and choose **当前文件** (current file), **已选文件** (selection) or **全部资源** (all assets).

**刷新** refreshes the file list and index hints. A manual query checks saved document bodies, title images and ordinary databases across open and closed ordinary notebooks. Encrypted notebooks are listed separately and excluded. A single database value counts once even when several notes embed it.

| Reference count | Meaning |
| --- | --- |
| `3` | The query finished checking its scope and found three direct references. |
| `≥3` | Three references were confirmed, but some sources could not be checked. |
| `—` | No count is available yet. |

Hover over the count to see when the query ran. **历史** indicates an earlier result. Each file path has its own count, even when two files have identical content.

## Check for unused, missing or duplicate files

These actions in **检查** cover the workspace regardless of the current search or filters. If **应用最新检查结果** appears, click it to update the list with the latest results.

| Goal | Steps |
| --- | --- |
| Find files with no direct references | Run **全部资源**, then select **筛选 → 引用状态 → 无引用**. Only complete checks with zero references qualify. |
| Find references to missing files | Use **快速检查缺失** for leads in open notebooks, or **完整检查缺失** to include closed ordinary notebooks and databases. Filter by **文件状态 → 缺失**. |
| Check references and missing files together | Run **检查引用与缺失**. Select a missing item to see its references in the right pane. **未确定** means the file’s presence could not be established. |
| Compare local copies | Run **检查重复文件** and open **重复**. When a filter matches one copy, the entire group stays visible. Copies marked **仅供对比** are excluded from batch selection. Results last for the plugin session. |

Checks never delete, merge or rewrite files. **A zero count does not establish that a file is safe to delete.** Keep SiYuan’s internal files, including `assets/ocr-texts.json` for OCR results and `assets/android-notification-texts.txt` for Android keep-alive notifications.

## Organize files by month

### New uploads

When you paste, drop or pick a file in the editor, Asset Hub tries to place new uploads in a folder based on the local upload month, such as `assets/2026/12/`. SiYuan keeps the original path when it reuses an existing file. If automatic filing is unavailable, the native upload continues.

### Migrate existing attachments

Migration moves originals and rewrites references. **Save your notes, finish syncing, then pause editing and synchronization on other devices.** Try one file first. Allow extra disk space roughly equal to the size of the selected files.

1. **Choose the scope.** Right-click a file and choose **按月迁移此文件** to preview that file alone. For a batch, choose **迁移全部** in the plugin settings. The default scope is the root of `data/assets/`. Enable **包含子文件夹** to include manually organized folders and older daily folders. List filters do not limit the batch.
2. **Review the paths.** The trailing SiYuan ID determines the year and month. For example, `assets/draft-20240528153000-abc1234.png` moves to `assets/2024/05/draft-20240528153000-abc1234.png`. Files already in place need no migration. The preview explains skips such as invalid IDs, destination conflicts, incomplete reference checks and associated OCR or annotation data.
3. **Review your selection.** Files with zero references are unchecked by default. Encrypted notebooks, external programs and links inside attachments may still rely on old paths. For nested files, **清理空目录** is on by default. It moves folders emptied by this migration and their newly empty parents into the batch backup. Clear it to preserve the folder structure.
4. **Confirm the migration.** Asset Hub compares copies with the originals byte for byte before rewriting references and again before backing up originals. **停止迁移** waits for submitted work to finish. This can include up to 16 files, the entire reference rewrite or up to four folders at the same depth. Stopping does not undo submitted changes.

### Read reports and locate backups

Choose **查看报告** to read the report or **复制报告路径** to copy its path. To revisit a batch, open **迁移历史** in the plugin settings. Reports include real filenames and paths. Review them before sharing.

Each batch has its own `asset-hub-backups/<batch>/` folder at the workspace root on the device running the kernel. **Backups stay outside SiYuan’s built-in sync.** New paths, reference changes and removal of old paths sync normally. If you use a remote web client, use the copied path on the kernel host.

- `report.md` contains the timeline, file outcomes and unresolved operations. A report error does not change the migration result.
- `manifest.json` lists the planned paths for each file. The `progress/` folder contains execution records. Large batches may use numbered subfolders.
- `originals/` contains backed-up files and `empty-folders/` contains moved directories. Interrupted operations can leave copies in `stage/` or at the destination.

If an older or interrupted batch has no report, choose **重建报告** in history. For incomplete records, first confirm the batch has stopped on all clients. Reconstruction uses the surviving records. It never repeats the migration, checks live files or replaces an existing report.

For unresolved operations, keep the backups and staged files. Compare the report, SiYuan history and later batches with the source files, destinations and current references. Copying an original back alone cannot restore its references.

## License

[MIT](LICENSE)
