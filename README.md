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

## Browse and reuse files

| View | How to use it |
| --- | --- |
| **All** | Search by filename, path or the name of a document that uses the file. Click a column heading to sort. |
| **Folders** | Browse by storage location. To copy a folder’s path, right-click it and choose **Copy folder path**. |
| **Documents** | Expand a document to see its attachments. A file can appear under several documents. |
| **Duplicates** | Choose **Check → Check for duplicates**, then compare files with identical content. |

In any view, open **Filters** to narrow the list by file status, type, extension, size, modification date, folder, reference status, source or notebook. For example, paste `assets/2026` into **Folder** and select **Include subfolders** to see files from every month that year.

- **Preview a file.** Hover over its icon to preview supported local images, PDFs, audio, video or text excerpts. Right-click the file and choose **Properties** for details.
- **Insert an existing file into a note.** Select a file, press `Ctrl+C` or right-click and choose **Copy asset reference**, then paste into the editor. Hold `Ctrl` or `⌘` while clicking to select several files. To insert a link to an image without embedding it, choose **Copy Markdown link**.
- **Start from a note.** Right-click an image or attachment link in the editor. Open the **Asset Hub** submenu and choose **Locate file**, **Properties** or **Check references to this file**.

## Find references

Select one or more files and click **Check** in the **References** pane on the right. If the pane is hidden, click **Reference hints** on the toolbar to reopen it.

You can also open the **Check** menu on the toolbar and choose **Current file**, **Selected files** or **All assets**.

**Refresh** updates only the file list and reference hints from SiYuan’s index. A manual check examines saved document content, title images and standard databases across both open and closed notebooks. Asset Hub lists encrypted notebooks separately and excludes them from the check. A database value counts once even if several notes embed it.

| Reference count | Meaning |
| --- | --- |
| `3` | The query finished checking its scope and found three direct references. |
| `≥3` | Three references were confirmed, but some sources could not be checked. |
| `—` | No count is available yet. |

Hover over a count to see when the check ran. A count prefixed with **Last:** comes from an earlier check. Each file path has its own count, even when two files have identical content.

## Check for unused, missing or duplicate files

The following actions in the **Check** menu ignore the current search and filters. If **Apply latest results** appears, click it to update the list.

| Goal | Steps |
| --- | --- |
| Find files with no direct references | Choose **All assets**, then select **Filters → References → Unreferenced**. Only files with a complete check and zero references qualify. |
| Find references to missing files | Choose **Quick missing file check** for leads in open notebooks or **Full missing file check** to include closed unencrypted notebooks and databases. Then select **Filters → File status → Missing**. |
| Check references and missing files together | Choose **Check references and missing files**. Select a missing item to see its references in the right pane. **Unknown** means Asset Hub could not verify whether the file exists. |
| Compare local copies | Choose **Check for duplicates** and open **Duplicates**. When a filter matches one copy, the entire group stays visible. Copies marked **Compare only** are excluded from batch selection. Results last for the plugin session. |

Checks never delete, merge or rewrite files. **A zero count does not establish that a file is safe to delete.** Keep SiYuan’s internal files, including `assets/ocr-texts.json` for OCR results and `assets/android-notification-texts.txt` for Android keep-alive notifications.

## Organize files by month

### New uploads

When you paste, drop or pick a file in the editor, Asset Hub tries to place new uploads in a folder based on the local upload month, such as `assets/2026/12/`. SiYuan keeps the original path when it reuses an existing file. If automatic filing is unavailable, the native upload continues.

### Migrate existing attachments

Migration moves originals and rewrites references. **Save your notes, finish syncing, then pause editing and synchronization on other devices.** Try one file first. Allow extra disk space roughly equal to the size of the selected files.

1. **Choose the scope.** Right-click a file and choose **Migrate by month** to preview that file alone. For a batch, open the plugin settings. By default, Asset Hub checks only the root of `data/assets/`. To include manually organized folders and older daily folders, enable **Include subfolders** before clicking **Migrate all**. List filters do not limit the batch.
2. **Review the paths.** The trailing SiYuan ID determines the year and month. For example, `assets/draft-20240528153000-abc1234.png` moves to `assets/2024/05/draft-20240528153000-abc1234.png`. Files already in place need no migration. The preview explains skips such as invalid IDs, destination conflicts, incomplete reference checks and associated OCR or annotation data.
3. **Review your selection.** Files with zero references are unchecked by default. Encrypted notebooks, external programs and links inside attachments may still rely on old paths. For nested files, **Clean up empty folders** is on by default. It moves folders emptied by this migration and their newly empty parents into the batch backup. Clear it to preserve the folder structure.
4. **Confirm the migration.** Asset Hub compares copies with the originals byte for byte before rewriting references and again before backing up originals. If you click **Stop migration**, Asset Hub waits for work already submitted to finish. This can include up to 16 files, the entire reference rewrite or up to four folders at the same depth. Stopping does not undo submitted changes.

### Read reports and locate backups

When migration finishes, choose **View report** or **Copy report path**. To revisit a batch, open **Migration history** in the plugin settings. Reports include real filenames and paths. Review them before sharing.

Each batch has its own `asset-hub-backups/<batch>/` folder at the workspace root on the device running the kernel. **Backups stay outside SiYuan’s built-in sync.** New paths, reference changes and removal of old paths sync normally. If you use a remote web client, use the copied path on the kernel host.

- `report.md` contains the timeline, file outcomes and unresolved operations. A report error does not change the migration result.
- `manifest.json` lists the planned paths for each file. The `progress/` folder contains execution records. Large batches may use numbered subfolders.
- `originals/` contains backed-up files and `empty-folders/` contains moved directories. Interrupted operations can leave copies in `stage/` or at the destination.

If an older or interrupted batch has no report, choose **Rebuild report** in **Migration history**. For incomplete records, first confirm the batch has stopped on all clients. Reconstruction uses the surviving records. It never repeats the migration, checks live files or replaces an existing report.

For unresolved operations, keep the backups and staged files. Compare the report, SiYuan history and later batches with the source files, destinations and current references. Copying an original back alone cannot restore its references.

## License

[MIT](LICENSE)
