# Asset Hub for SiYuan

Browse images, documents, audio and video in SiYuan. Find an attachment, see which notes use it and reuse it in a new note.

[简体中文](README_zh_CN.md) · [Download plugin](https://github.com/CherryGS/sy-asset-hub/releases/latest/download/package.zip) · [Report an issue](https://github.com/CherryGS/sy-asset-hub/issues)

![A floating preview of Valley sunrise in dark mode, with three notes that reference it on the right](screenshots/preview-en.png)

## Highlights

- **[Browse and reuse files](#browse-and-reuse-files)** by folder or note. Step through a filtered list or just the files you select.
- **[Find references](#find-references)** in note bodies, title images and standard databases, even in closed notebooks. Encrypted notebooks are excluded.
- **[Check for missing files and duplicates](#check-for-missing-files-and-duplicates)** to find notes with broken links or compare reference counts for identical files at different paths.
- **[Organize assets by month](#organize-assets-by-month)** as you upload them. For existing files, preview the new paths before moving files and updating references.
- **[Image filters and conversion](#image-display-and-conversion)** let you dim or invert images in dark mode and convert still images to AVIF locally.

## Quick start

| SiYuan version and client | Available features |
| --- | --- |
| 3.8.5 or later on desktop and desktop web | Browse, preview and reuse files, find references and check for missing or duplicate files |
| 3.9.1 on desktop and desktop web | Also supports monthly filing, migration and history, night image filters, automatic and manual AVIF conversion |
| 3.9.1 on mobile and mobile web | Night image filters and automatic conversion in the regular editor |

**First use on desktop**

1. For manual installation, extract `package.zip` into `data/plugins/sy-asset-hub/` in your workspace. Check that it directly contains `plugin.json`, `index.js` and `avif-worker.js`.
2. Reload SiYuan and enable **Asset Hub** in the installed plugins list. Click the folder icon at the top right or search for **Asset Hub** in the command palette.
3. Select an image and click **Check** in the **References** pane. In the screenshot above, three notes use *Valley sunrise*. Hover over the file icon to preview the image.

Asset Hub manages the workspace’s `data/assets/` folder and its subfolders. Notebook-local assets and external links are outside its scope.

## Browse and reuse files

- **Search** in **All** by filename, path or the name of a note that uses the file. Click a column heading to sort or filter by type, size, folder, notebook and more.
- **Browse by folder or note.** Right-click a folder in **Folders** to copy its path. Expand a note in **Documents** to see its attachments.
- **Inspect a file.** Hover over its icon to preview it or press `Alt+Enter` for properties.
- **Insert a file.** Select it, press `Ctrl+C` or choose **Copy asset reference** from its context menu, then paste into the editor. Hold `Ctrl` or `⌘` while clicking to select several files. To link to an image without embedding it, choose **Copy Markdown link**.
- **Start from a note.** Right-click an image or attachment link and choose **Locate file**, **Properties** or **Check references to this file** under **Asset Hub**.

### Browse files in the Asset Hub tab

Double-click a previewable file and use `←` / `→` to move between files. You can also choose **Browse files** from the context menu or hover preview.

- **Current list.** The viewer follows your search, filters and sort order. It skips collapsed groups and shows each file once.
- **Selected files only.** Select several files and double-click one of them to browse in list order. Double-click an unselected file to browse the current list.

![Sunset ridge in the viewer, with file navigation at the top and image zoom controls below](screenshots/viewer-en.png)

Press `Esc` to return to the last file you viewed. Your selection and the references pane stay as they were. Press `Space` to toggle the focused row or `Enter` to open a supported file in SiYuan.

## Find references

Select one or more files and click **Check** in the **References** pane on the right. If the pane is hidden, click **Reference hints** on the toolbar. You can also open the **Check** menu and choose **Current file**, **Selected files** or **All assets**.

Checks cover saved note bodies, title images and standard databases in open and closed notebooks. Encrypted notebooks are listed separately and excluded. Each database value counts once. Click a result with an arrow to jump to the reference. Asset Hub asks before opening a closed notebook.

| Refs | Meaning |
| --- | --- |
| `3` | The check finished its scope and found three direct references. |
| `≥3` | At least three references were confirmed, but some sources could not be checked. |
| `—` | No count is available yet. |
| **New hints** | The index has newer evidence of a reference. Check again before relying on an earlier zero count. |

Hover over a count to see when it was checked. When local storage is available, Asset Hub saves results and marks earlier ones with **Last:**.

## Check for missing files and duplicates

The following actions in the **Check** menu ignore the current search and filters. If **Apply latest results** appears, click it to update the list.

| Goal | Steps |
| --- | --- |
| Find files with no direct references | Run **All assets**, then choose **Filters → References → Unreferenced**. Only files with a complete check and zero references qualify. |
| Find missing attachments | **Quick missing file check** looks for leads in open notebooks. **Full missing file check** also covers closed unencrypted notebooks and databases. Then choose **File status → Missing**. |
| Check references and missing files together | Choose **Check references and missing files**. Select a missing item to see its references on the right. **Unknown** means Asset Hub could not verify whether the file exists. |
| Compare files with identical content | Choose **Check for duplicates**, then open **Duplicates** to compare paths and reference counts within each group. |

![Two groups of duplicates. Valley sunrise has three references while the copy in another folder has none.](screenshots/duplicates-en.png)

Each path has its own count. When a filter matches one copy, the whole group stays visible. Copies marked **Compare only** are excluded from batch selection. Duplicate results last for the plugin session.

Checks never delete, merge or rewrite files. **A zero count does not mean a file is safe to delete.** Encrypted notebooks, external programs or links inside attachments may still use it.

## Organize assets by month

New uploads use the **local date when the upload starts**. Existing files use the **date in the SiYuan ID at the end of the filename**. You can use either feature independently.

### New uploads

In **Asset Hub settings → Asset migration**, turn on **File new uploads by month**. It’s **off by default**, so check this switch if you previously used automatic filing. The setting saves automatically and applies to the next upload, even with the Asset Hub tab closed.

![File new uploads by month is off by default. Controls for migrating existing assets and viewing migration history appear below it.](screenshots/uploads-en.png)

For example, when you paste, drop or pick a file in December 2026, Asset Hub tries to save it in `data/assets/2026/12/`. If the destination can’t be set reliably, SiYuan handles the upload as usual. Reused files keep their paths. With **Convert on paste** enabled, newly converted AVIF files also use the upload month.

To see the monthly folders for a whole year, enter `assets/2026` under **Filters → Folder** and select **Include subfolders**.

### Migrate existing attachments

> **Migration moves originals and rewrites references.** Save your notes, finish syncing, then pause editing and sync on other devices. Try a single file first. Allow extra disk space roughly equal to the size of the selected files.

1. **Choose a scope.** Right-click a file and choose **Migrate by month** or preview a batch under **Asset migration → Migrate all**. Batches cover only the root of `data/assets/` unless you select **Include subfolders**. List filters do not apply.
2. **Check paths and references.** The ID for *Sunset ridge* starts with `202609`, so the file moves to `assets/2026/09/` with its name unchanged. The preview explains skips such as invalid IDs, conflicting paths, incomplete reference checks or associated OCR or annotation data.

   ![Migration preview listing original paths, proposed monthly folders and reference counts for three attachments](screenshots/migration-en.png)

3. **Review the selection.** Files with zero references start unchecked. **Clean up empty folders** is checked by default when subfolders contain eligible files. Select a file in a subfolder to change this option. Clear it to preserve the folder structure.
4. **Confirm migration.** Asset Hub compares copies with originals byte for byte before rewriting references. It verifies the files and references at both paths before moving originals to the backup. Cleanup also backs up folders emptied by this migration and any newly empty parent folders.

**Stop migration** waits for work already submitted to finish. **There is no automatic rollback.** Choose **View report** or **Copy report path** on the results screen. See [migration reports and backups](#migration-reports-and-backups) for interrupted batches.

**Backups stay outside SiYuan’s built-in sync.** New paths, reference changes and removal of old paths sync normally.

## Image display and conversion

### Night image filter

On SiYuan 3.9.1, Asset Hub inverts local images by default in dark mode. Open **Asset Hub settings → Night image filter** to turn it off, select **Dim** or adjust brightness (10–100%, initially 70%). The **Per-image filter** sample lets you preview a choice without saving it.

![Night image filter settings with the original landscape, the inverted preview and per-image choices](screenshots/night-en.png)

- **Adjust one image.** In dark mode, open the editor’s image menu or right-click one local image in the asset list. Choose **Use default**, **Invert** or **Dim**. Choices follow the image address, including any notebook qualifier. Reopen other windows to see changes.
- **View original colors.** Disable **Keep filter when zoomed in** for the full viewer, separate image tabs and zoomed hover previews.

Filters change how images appear without editing notes or files. Light mode, external images, printing and exports stay unchanged.

### Convert to AVIF

On SiYuan 3.9.1, open **Asset Hub settings → Image conversion** to convert still PNG, JPEG and WebP images to AVIF locally. Changes save automatically.

> **AVIF conversion is lossy and discards metadata such as C2PA Content Credentials.** Successful automatic conversion uploads only the AVIF. Keep a separate original if you need it or its credentials.

#### Convert before upload

**Convert on paste** is off by default. The initial quality is 50 and automatic conversion requires at least 10% savings. Insufficient savings, unsupported formats, failures and timeouts leave the original in use.

On mobile and mobile web, **Convert picked images** works independently of **Convert on paste**. Both start off. Fixed-count multi-file selections stay untouched to protect possible Live Photo pairs. Quick Notes created by a system shortcut bypass this flow.

#### Convert existing images

> On desktop, **Show “Convert to AVIF”** is on by default. Manual conversion keeps the originals, uploads only smaller AVIF files and updates eligible references **across the workspace**. Total storage may increase.

- **One image.** Right-click an editable image in the editor or a single local image in the asset list and choose **Convert to AVIF**.
- **Several images.** In **All**, filter by extension. Check individual files or Shift-click a range. Use the header checkbox or press `Ctrl+A` / `⌘A` in the list to select every match, including off-screen files. Click **Batch convert to AVIF** in the footer or right-click a selected row.
- **Review and confirm.** Check the files and the number of eligible references. Images with no replaceable references are skipped with an explanation. Batch conversion uses the manual conversion switch and compression quality.

![Batch conversion preview showing three PNG files, their eligible references and the compression quality](screenshots/batch-en.png)

Manual conversion uses the source image’s subfolder regardless of the upload filing switch. For originals directly under `assets/`, the trailing SiYuan ID determines the year and month. Root images without a valid ID are skipped with an explanation. If SiYuan reuses an existing AVIF, it stays at its actual path.

An interruption may leave some references updated or an unused AVIF behind. Check the references before retrying.

## FAQ

### Why is the reference count still blank after a refresh?

**Refresh** updates the file list and index hints. To count direct references, select a file and click **Check** in the **References** pane. Filters use existing results and hints. To find attachments used as title images, run **Check → All assets**, then choose **Filters → Source → Title image**.

### Why can’t I preview some files?

Both the viewer and hover previews require the file to be downloaded to the device running the SiYuan kernel. The limits are 5 MiB for images, 8 MiB for PDFs, 16 MiB for audio or video and 2 MiB for UTF-8 text. Text previews show the first 64 KiB.

Double-clicking a file without a preview tries to open it in SiYuan, then shows its properties if that fails. In the viewer, you can still move on to the next file.

### Which internal files should I keep?

Keep SiYuan’s internal files, including `assets/ocr-texts.json` for OCR results and `assets/android-notification-texts.txt` for Android keep-alive notifications.

### Can I use Asset Hub with TickT Toolkits?

If you also use TickT Toolkits, disable its corresponding night image filter or AVIF feature to avoid processing images twice. The plugins store preferences independently.

### When does Asset Hub read local files directly?

On Windows desktop 3.9.1, Asset Hub reads local directories and files directly when it can verify that the workspace is local. Otherwise it uses the SiYuan API.

## Migration reports and backups

Reopen reports under **Asset migration → Migration history**. Check filenames and paths before sharing.

Backups are in `asset-hub-backups/<batch>/` at the workspace root on the device running the SiYuan kernel. Use paths copied from a remote web client on that device.

| File or folder | Contents |
| --- | --- |
| `report.md` | Timeline, file outcomes and unresolved operations. Failure to save the report does not change the migration result. |
| `manifest.json`, `progress/` | Planned paths and execution records. Large batches may use numbered subfolders. |
| `originals/`, `empty-folders/` | Backed-up originals and moved directories. Interrupted operations can leave copies in `stage/` or at the destination. |

If an older or interrupted batch has no report, choose **Rebuild report** in **Migration history**. For incomplete records, first confirm that the batch has stopped on all clients. Rebuilding uses the surviving records. It never repeats the migration, checks live files or replaces an existing report.

For unresolved operations, keep backups and staged files. Compare the report, SiYuan history and later batches with the source files, destinations and current references. Copying back an original alone cannot restore its references.

## Credits and license

Thanks to Quincy Zou for [Assets Manager (siyuan-assets-manager)](https://github.com/famotime/siyuan-assets-manager), a SiYuan community plugin that inspired several Asset Hub features.

[MIT license](LICENSE)
