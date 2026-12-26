# Asset Hub for SiYuan

Browse attachments one by one, reuse them in notes, find references, check for missing files and compare duplicates. Asset Hub covers the workspace’s `data/assets/` folder and its subfolders. Notebook-local assets and external links are outside its scope.

[简体中文](README_zh_CN.md) · [Download plugin](https://github.com/CherryGS/sy-asset-hub/releases/latest/download/package.zip) · [Report an issue](https://github.com/CherryGS/sy-asset-hub/issues)

![A floating preview of Valley sunrise in dark mode, with three notes that reference it on the right](screenshots/preview-en.png)

## Install and open

1. For a manual install, extract the downloaded `package.zip` into `data/plugins/sy-asset-hub/` in your workspace. Check that this folder directly contains `plugin.json`, `index.js` and `avif-worker.js`.
2. Reload SiYuan and enable **Asset Hub** in the list of installed plugins. Use its settings button to configure filing, image filters and conversion.
3. On desktop, click the folder icon at the top right or search for **Asset Hub** in the command palette to open the file list.

**Monthly filing is off by default.** If you’re upgrading from a version that automatically filed new uploads, turn it on under **Asset migration** to keep using it.

| SiYuan version and client | Available features |
| --- | --- |
| 3.8.5 or later on desktop and desktop web | Browse, preview and reuse files, find references and check for missing or duplicate files |
| 3.9.1 on desktop and desktop web | Also supports monthly filing, migration and history, night image filters, automatic and manual AVIF conversion |
| 3.9.1 on mobile and mobile web | Night image filters and automatic conversion in the regular editor |

On Windows desktop 3.9.1, Asset Hub reads local directories and files directly when it can verify that the workspace is local. Otherwise it uses the SiYuan API.

## Browse files in the Asset Hub tab

**Double-click a file** to see a larger preview. Use `←` / `→` or the arrows at the top to switch files. You can also choose **Browse files** from the right-click menu or the preview that appears when you hover over a file icon.

| What to browse | How to start |
| --- | --- |
| Current list | With zero or one file selected, double-click any previewable file. The viewer respects your search, filters and sort order, skipping collapsed groups. A file listed under several notes appears only once. |
| Selected files only | Select several files, then double-click one of them. The viewer follows list order even when the files are far apart. Double-click an unselected file to browse the current list instead. |

In the example below, **Selected files** and `2 / 3` show that you’re viewing the second of three selected images.

![Sunset ridge in the viewer, with file navigation at the top and image zoom controls below](screenshots/viewer-en.png)

Press `Esc` or click the close button at the top right to return to the list. The list scrolls to the **last file you viewed** and outlines the focused row. The selection and references pane stay as they were. Press `Space` to select or deselect that row.

Press `Enter` to open a file directly in SiYuan. Double-clicking a file that cannot be previewed also tries to open it in SiYuan. If that fails, Asset Hub shows its properties. If a preview is unavailable while browsing, you can still move on to the next file.

Both the viewer and hover previews require the file to be downloaded to the device running the SiYuan kernel. The limits are 5 MiB for images, 8 MiB for PDFs, 16 MiB for audio or video and 2 MiB for UTF-8 text. Text previews show the first 64 KiB.

## Organize assets by month

### New uploads

Open **Asset Hub settings → Asset migration** and turn on **File new uploads by month**. The change saves automatically and applies to the next upload, even when the Asset Hub tab is closed.

![File new uploads by month is off by default. Controls for migrating existing assets and viewing migration history appear below it.](screenshots/uploads-en.png)

| Switch | When you paste, drop or pick files in the editor |
| --- | --- |
| Off (default) | SiYuan chooses the upload folder. Asset Hub shows no filing notices. |
| On | Asset Hub tries to save new files under `data/assets/YYYY/MM/` using the local date when the upload starts. For example, a December 2026 upload goes to `data/assets/2026/12/`. If Asset Hub can’t reliably set the destination, SiYuan handles the upload as usual. |

When SiYuan reuses a file, it keeps its existing path. The switch never moves earlier uploads or changes **Convert on paste**. With both switches on, images converted to AVIF on paste also use the upload month.

### Migrate existing attachments

You can preview and confirm a migration even with automatic filing off. Migration uses the **year and month in the trailing SiYuan ID** and keeps the filename.

> **Migration moves originals and rewrites references.** Save your notes, finish syncing, then pause editing and sync on other devices. Try a single file first. Allow extra disk space roughly equal to the size of the selected files.

1. **Choose a scope.** Right-click one file and choose **Migrate by month**. For a batch, open **Asset migration** and click **Migrate all** to preview. The default scope is the root of `data/assets/`. Turn on **Include subfolders** for manually organized folders and older daily folders. List filters do not limit the batch.
2. **Check the paths and references.** In the example below, the ID for *Sunset ridge* starts with `202609`, so its destination is `assets/2026/09/`. Files already in place need no migration. The preview explains skips such as invalid IDs, destination conflicts, incomplete reference checks and associated OCR or annotation data.

   ![Migration preview listing original paths, proposed monthly folders and reference counts for three attachments](screenshots/migration-en.png)

3. **Review the selection.** Files with zero references start unchecked. Encrypted notebooks, external programs and links inside attachments may still use the old paths. When eligible files are in subfolders, **Clean up empty folders** appears checked by default. Select a file in a subfolder to change it. Clear the option to preserve the folder structure.
4. **Confirm migration.** Asset Hub compares copies with originals byte for byte before rewriting references. It checks references at the old and new paths and compares the files again before moving originals to the backup. Cleanup also moves folders emptied by this migration and any newly empty parent folders to the backup.

**Stop migration** waits for work already submitted to finish. This can include up to 16 files, the entire reference rewrite or up to four folders at the same depth. **There is no automatic rollback.**

### Read reports and locate backups

Choose **View report** or **Copy report path** on the results screen. To revisit a batch, open **Asset migration → Migration history**. Reports contain real filenames and paths. Review them before sharing.

Each batch has an `asset-hub-backups/<batch>/` folder at the workspace root on the device running the kernel. **Backups stay outside SiYuan’s built-in sync.** New paths, reference changes and removal of old paths sync normally. On a remote web client, use the copied path on the kernel host.

| File or folder | Contents |
| --- | --- |
| `report.md` | Timeline, file outcomes and unresolved operations. Failure to save the report does not change the migration result. |
| `manifest.json`, `progress/` | Planned paths and execution records. Large batches may use numbered subfolders. |
| `originals/`, `empty-folders/` | Backed-up originals and moved directories. Interrupted operations can leave copies in `stage/` or at the destination. |

If an older or interrupted batch has no report, choose **Rebuild report** in **Migration history**. For incomplete records, first confirm that the batch has stopped on all clients. Rebuilding uses the surviving records. It never repeats the migration, checks live files or replaces an existing report.

For unresolved operations, keep backups and staged files. Compare the report, SiYuan history and later batches with the source files, destinations and current references. Copying back an original alone cannot restore its references.

## Browse and reuse files

- **Find a file.** In **All**, search by filename, path or the name of a document that uses the file. Click a column heading to sort. **Filters** can narrow the list by file status, type, extension, size, modification date, folder, reference status, source or notebook.
- **Browse by location or note.** In **Folders**, right-click a folder to **Copy folder path**. In **Documents**, expand a note to see its files. An attachment can appear under several notes.
- **Preview a file.** Hover over its icon for a quick preview. Right-click and choose **Properties** or press `Alt+Enter` for file details.
- **Insert an existing file.** Select a file, press `Ctrl+C` or choose **Copy asset reference** from its context menu, then paste into the editor. Hold `Ctrl` or `⌘` while clicking to select several files. To link to an image without embedding it, choose **Copy Markdown link**.
- **Start from a note.** Right-click an image or attachment link in the editor. Open **Asset Hub** and choose **Locate file**, **Properties** or **Check references to this file**.

To see the monthly folders for a whole year, enter `assets/2026` under **Filters → Folder** and select **Include subfolders**.

## Find references

Select one or more files and click **Check** in the **References** pane on the right. If the pane is hidden, click **Reference hints** on the toolbar. You can also open the **Check** menu and choose **Current file**, **Selected files** or **All assets**.

**Refresh** updates the file list and index hints. A manual check examines saved note content, title images and standard databases across open and closed notebooks. Encrypted notebooks are listed separately and excluded. A database value counts once even if several notes embed it.

| Refs | Meaning |
| --- | --- |
| `3` | The check finished its scope and found three direct references. |
| `≥3` | At least three references were confirmed, but some sources could not be checked. |
| `—` | No count is available yet. |
| **New hints** | The index has newer evidence of a reference. Check again before relying on an earlier zero count. |

Hover over a count for the time of the check. Asset Hub keeps results locally when storage is available. **Last:** marks an earlier result. Filters use existing results and index hints. To find title images, run **Check → All assets**, then choose **Filters → Source → Title image**.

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

Checks never delete, merge or rewrite files. **A zero count does not establish that a file is safe to delete.** Keep SiYuan’s internal files, including `assets/ocr-texts.json` for OCR results and `assets/android-notification-texts.txt` for Android keep-alive notifications.

## Night image filter

On SiYuan 3.9.1, Asset Hub inverts local images by default in dark mode. Open **Asset Hub settings → Night image filter** to turn it off, select **Dim** or adjust brightness (10–100%, initially 70%). The **Per-image filter** sample lets you preview a choice without saving it.

![Night image filter settings with the original landscape, the inverted preview and per-image choices](screenshots/night-en.png)

- **Adjust one image.** In dark mode, use the editor’s image menu or right-click a single local image in the desktop asset list. Choose **Use default**, **Invert** or **Dim**. Once saved, matching images update in this window. Reopen other windows to see the change. Choices follow the image address, including any notebook qualifier.
- **View original colors.** Turn off **Keep filter when zoomed in** for the full image viewer, an image opened in its own tab or a zoomed floating preview.

The filter works in notes and previews on desktop and mobile, including their web interfaces. The desktop asset tab also filters thumbnails, properties and floating previews. Light mode, external images, printing and exports stay unchanged. Filters never modify your notes or image files.

## Image conversion

On SiYuan 3.9.1, open **Asset Hub settings → Image conversion** to convert still PNG, JPEG and WebP images to AVIF locally. Changes save automatically.

### Convert before upload

**Convert on paste** is off by default. The initial quality is 50 and automatic conversion requires at least 10% savings. Insufficient savings, unsupported formats, failures and timeouts leave the original in use.

**AVIF is lossy. Successful automatic conversion uploads only the AVIF.** Single, batch and automatic conversion accept still PNGs with custom ancillary metadata. The result omits source metadata such as C2PA Content Credentials. Keep a separate original if you need it or its credentials.

On mobile and mobile web, **Convert picked images** works independently of **Convert on paste**. Both start off. Fixed-count multi-file selections stay untouched to protect possible Live Photo pairs. Quick Notes created by a system shortcut bypass this flow.

### Convert existing images

On desktop, **Show “Convert to AVIF”** is on by default. Manual conversion keeps the originals, uploads only smaller AVIF files and updates eligible references **across the workspace**. Total storage may increase.

- **One image.** Right-click an editable image in the editor or a single local image in the asset list and choose **Convert to AVIF**.
- **Several images.** In **All**, filter by extension. Check individual files or Shift-click a range. Use the header checkbox or press `Ctrl+A` / `⌘A` in the list to select every match, including off-screen files. Click **Batch convert to AVIF** in the footer or right-click a selected row.
- **Review and confirm.** Check the files and the number of eligible references. Images with no replaceable references are skipped with an explanation. Batch conversion uses the manual conversion switch and compression quality.

![Batch conversion preview showing three PNG files, their eligible references and the compression quality](screenshots/batch-en.png)

Manual conversion uses the source image’s subfolder regardless of the upload filing switch. For originals directly under `assets/`, the trailing SiYuan ID determines the year and month. Root images without a valid ID are skipped with an explanation. If SiYuan reuses an existing AVIF, it stays at its actual path.

An interruption may leave some references updated or an unused AVIF behind. Check the references before retrying.

## Compatibility and credits

If you also use TickT Toolkits, disable its corresponding night image filter or AVIF feature to avoid processing images twice. The plugins store preferences independently.

Thanks to Quincy Zou for [Assets Manager (siyuan-assets-manager)](https://github.com/famotime/siyuan-assets-manager), a SiYuan community plugin that inspired several Asset Hub features.

[MIT license](LICENSE)
