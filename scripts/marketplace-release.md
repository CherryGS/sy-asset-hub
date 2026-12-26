# Local releases for Asset Hub

Run these commands from the repository root with Node.js 24 or later and the pnpm version pinned in `package.json`. The workflow uses local Git, pnpm and GitHub CLI. It does not depend on a hosted runner.

## Local development

From the repository root, `pnpm build` builds and **updates the installed plugin in `E:\Data\Siyuan`**.
Use `pnpm build:test` for `E:\Data\SYTest`, or `pnpm build "D:\My Workspace"` to select another existing workspace.
Pass the workspace root containing `conf` and `data`. Reload SiYuan after deployment and enable Asset Hub on first install.

Deployment updates only `index.js`, `avif-worker.js`, `LICENSE-avif.txt`, `plugin.json`, `icon.png`, `LICENSE` and the two readmes inside `data/plugins/sy-asset-hub`.
For a build without installation use `pnpm build:artifacts`. The watch command `pnpm dev` also writes only to the local build directory.

The editable artwork is `apps/plugin/icon.svg`. When changing it, regenerate the packaged PNG from the repository root with ImageMagick.

```powershell
magick -background none -density 960 apps/plugin/icon.svg -resize 160x160 -strip PNG32:apps/plugin/public/icon.png
```

## Build and rehearse

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm package
pnpm release --current --dry-run
```

- `pnpm check` runs lint, type checking, plugin, deployment, packaging and publishing tests, then builds the plugin. Publishing tests use temporary Git repositories and simulate GitHub calls. Checks, packaging and publishing never deploy to a local workspace.
- `pnpm package` rebuilds and writes `apps/plugin/dist/package.zip`. The archive contains the CommonJS bundle with inline styles, the manifest, the icon, both readmes, the project license and dependency notices. Running the build again clears the archive.
- To package an existing build after checks, run `pnpm package:artifacts --tag v0.1.0` with the matching tag. Both manifests and the built version must agree.
- `--dry-run` previews the release plan offline. It skips building, pushing, tagging and GitHub requests. Use `pnpm release --bump patch --dry-run` to preview an increment.

## Publish when ready

The intended destination is the public GitHub repository in `apps/plugin/public/plugin.json`. Provision it separately and configure a single matching `origin`. Sign in with `gh auth login` and check Git push access. Start from a clean working tree on the default branch. For an empty remote the current local branch will be the first branch pushed. Review all local history that will become public.

Run `pnpm release --current` for the committed 0.1.0 version. For later versions run `pnpm release` to select current, patch, minor or major. Pass `--notes temp/release-notes.md` for custom notes. Otherwise the script uses commit subjects since the last Latest release. Review the destination, notes, SHA-256 and proposed tag before confirming. The `--yes` flag skips that confirmation.

The script checks the repository and release history, runs the local checks and packages the tested files. A bump changes and commits only `apps/plugin/package.json` and `apps/plugin/public/plugin.json`. Current mode tags the tested commit directly. The script pushes the branch and annotated tag atomically, creates a GitHub Latest release with `package.zip`, and verifies the release, attachment size and available digest. Marketplace submission is separate.

## Recovery

Canceling before publication restores script-owned version edits when unchanged. The build directory may still contain the candidate version. Rebuild before local installation.

After a commit or tag, inspect `git status`, `git show v0.1.0`, `git ls-remote origin` and `gh release view v0.1.0` with the intended version. Keep the recovery directory printed under Git's private `plugin-releases/` directory. Verify that the tag points at the checked commit and the package matches the reviewed checksum before retrying a failed push or upload. Never increment again just to recover a partial release.

The publishing workflow and tests adapt the local scripts from [sy-another-graph](https://github.com/CherryGS/sy-another-graph). Their original license is preserved in [scripts/LICENSE](LICENSE).
