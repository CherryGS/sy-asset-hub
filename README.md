# Asset Hub for SiYuan

> **On SiYuan 3.9.1 desktop and desktop web, enabling Asset Hub changes where new attachments are saved, even when its tab is closed.**
>
> Asset Hub tries to save files you paste, drop or select in the editor under `data/assets/YYYY/MM/` for the current month, for example `data/assets/2026/12/`. If this is unavailable, SiYuan uploads the files as usual. Existing attachments stay in place, including files that SiYuan reuses.

[简体中文](README_zh_CN.md)

Use a dedicated SiYuan tab to browse attachments, find their references, check for missing or duplicate files, and organize older files by month. The asset browser covers the workspace’s `data/assets/` folder and its subfolders. Notebook-local assets and external links are outside its scope.

Thanks to Quincy Zou for [Assets Manager (siyuan-assets-manager)](https://github.com/famotime/siyuan-assets-manager), a SiYuan community plugin that inspired the design of several Asset Hub features.

## Install and open

1. For a manual install, download [`package.zip` from the latest release](https://github.com/CherryGS/sy-asset-hub/releases/latest/download/package.zip). Extract it into `data/plugins/sy-asset-hub/` in your workspace. Check that the folder directly contains `plugin.json`, `index.js` and `avif-worker.js`.
2. Reload SiYuan and enable **Asset Hub** in the list of installed plugins.
3. On desktop, click the folder icon at the top right or search for **Asset Hub** in the command palette.

Asset Hub requires SiYuan 3.8.5 or later on desktop or in the desktop web interface. **Automatic monthly filing, migration and migration history currently work only with SiYuan 3.9.1.** On Windows desktop 3.9.1, Asset Hub reads local directories and files directly when it can verify the local workspace. Otherwise it uses the SiYuan API.

## Night image filter

On **SiYuan 3.9.1**, Asset Hub inverts local images by default in dark mode. If you also use TickT Toolkits, disable its night image filter to avoid applying two filters. The plugins store their choices independently.

- **Change the default.** Open **Night image filter** in Asset Hub’s settings to turn it off, choose **Dim** or adjust brightness (10–100%, initially 70%). The sample lets you try a single-image choice without saving it.
- **Change one image.** In dark mode, use the editor’s image menu or right-click a single local image in the desktop asset list. Choose **Use default**, **Invert** or **Dim**. After a successful save, matching images update in this window. Reopen other windows to see the change. Choices follow the image address, including any notebook qualifier.
- **View images.** Desktop and mobile, including the web interfaces, support note images and previews. The desktop asset tab also filters thumbnails, properties and floating previews. Turn off **Keep filter when zoomed in** to see original colors in the image viewer, in an opened image tab or when zooming into a floating preview.

Light mode, external images, print and exports stay unchanged. Filters never modify your notes or image files.

## Convert images to AVIF

On **SiYuan 3.9.1**, open Asset Hub’s plugin settings and choose **Image conversion**. Changes save automatically. If you use TickT Toolkits, turn off its AVIF feature first to avoid handling the same upload twice. Asset Hub keeps its own settings.

Single, batch and automatic conversion accept still PNGs with custom ancillary metadata. The AVIF output omits source metadata such as C2PA Content Credentials. Keep the original PNG if you need those credentials.

- **Convert on paste** is off by default. It can compress still PNG, JPEG and WebP images locally before upload. AVIF is lossy. **Only the selected version is uploaded**, so keep a separate original if you need one. The default quality is 50. Automatic conversion requires at least 10% savings by default. Unsupported, failed and timed-out items keep their originals. Desktop monthly filing works independently.
- **Convert to AVIF** is available by default from an editable image’s context menu and from a single local image in Asset Hub. After confirmation, a smaller AVIF can replace eligible references **across the workspace**. This keeps the original file. If the operation is interrupted, check the references before trying again. Some may have changed, and an unused AVIF may remain.
- **Batch convert to AVIF** in **All**. Filter by extension for PNG, JPEG or WebP. Check individual rows or Shift-click a range. Use the header checkbox or press `Ctrl+A` / `⌘A` in the file list to select every match, including off-screen files. With multiple files selected, use the footer button or right-click a selected row. Review the files and references before confirming. Images without eligible references are skipped with an explanation. The batch uses the manual conversion switch and compression quality, uploads only smaller AVIF files and replaces eligible references across the workspace. Originals remain, so total storage may increase. Check uncertain updates before retrying.
- **Where manual conversions go.** Single and batch conversions save each new AVIF in the source image’s subfolder. For images directly under `assets/`, the year and month in the original filename’s trailing SiYuan ID determine the folder, such as `assets/2024/05/`. Root images without a valid ID are skipped with an explanation. If SiYuan reuses an existing AVIF, it stays at its actual path.
- **Mobile and mobile web** support automatic conversion only in the regular editor. Paste and the image picker have separate switches, both off by default. Fixed-count multi-file selections stay untouched to protect possible Live Photo pairs. Native shortcut quick notes bypass this flow. The browser tab, manual conversion, monthly filing and migration are desktop features.

For migration controls, open the separate **Migrate existing assets by month** settings page.

## Browse and reuse files

| View | How to use it |
| --- | --- |
| **All** | Search by filename, path or the name of a document that uses the file. Click a column heading to sort. |
| **Folders** | Browse by storage location. To copy a folder’s path, right-click it and choose **Copy folder path**. |
| **Documents** | Expand a document to see its attachments. A file can appear under several documents. |
| **Duplicates** | Choose **Check → Check for duplicates**, then compare files with identical content. |

In any view, open **Filters** to narrow the list by file status, type, extension, size, modification date, folder, reference status, source or notebook. For example, paste `assets/2026` into **Folder** and select **Include subfolders** to see files from every month that year.

- **Preview a file.** Hover over its icon. For supported files downloaded to the device running SiYuan’s kernel, the limits are 5 MiB for images, 8 MiB for PDFs, 16 MiB for audio or video and 2 MiB for UTF-8 text. Text previews show up to the first 64 KiB. Right-click the file and choose **Properties** for details.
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
| **New hints** | The index has newer evidence of a reference. Run the check again before relying on the previous zero count. |

Hover over a count to see when the check ran. **Last:** marks a result from an earlier check. Asset Hub saves check results locally when storage is available. Each file path has its own count, even when two files have identical content.

Filters use existing results and index hints. To find attachments used as title images, run **Check → All assets** first, then choose **Filters → Source → Title image**.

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

1. **Choose the scope.** Right-click a file and choose **Migrate by month** to preview that file alone. For a batch, open the plugin settings. By default, Asset Hub checks only the root of `data/assets/`. To include manually organized folders and older daily folders, enable **Include subfolders**. Click **Migrate all** to open the preview. List filters do not limit the batch.
2. **Review the paths.** The trailing SiYuan ID determines the year and month. For example, `assets/draft-20240528153000-abc1234.png` moves to `assets/2024/05/draft-20240528153000-abc1234.png`. Files already in place need no migration. The preview explains skips such as invalid IDs, destination conflicts, incomplete reference checks and associated OCR or annotation data.
3. **Review your selection.** Files with zero references are unchecked by default. Encrypted notebooks, external programs and links inside attachments may still rely on old paths. When eligible files are in subfolders, the preview shows **Clean up empty folders**. This option is checked by default and becomes available when you select a file in a subfolder. It moves folders emptied by this migration and their newly empty parents into the batch backup. Clear it to preserve the folder structure.
4. **Start the migration.** Click **Confirm migration**. Asset Hub compares copies with the originals byte for byte before rewriting references. It then checks references at both the old and new paths and compares the files again before moving the originals to the backup. If you click **Stop migration**, Asset Hub waits for work already submitted to finish. This can include up to 16 files, the entire reference rewrite or up to four folders at the same depth. There is no automatic rollback.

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
