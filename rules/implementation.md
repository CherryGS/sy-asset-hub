# Implementation rules

## Commands

Run these from the workspace root.

- `pnpm install --frozen-lockfile` installs the locked dependencies.
- `pnpm dev` watches the plugin and rebuilds its local output.
- `pnpm lint`, `pnpm typecheck`, and `pnpm test` check the workspace.
- `pnpm build:artifacts` builds only in `apps/plugin/dist/`. Root `pnpm build`
  also deploys to the local SiYuan workspace. Checks, packaging and publishing
  must use the build-only command and never update a live workspace.

See the scripts in the root and member `package.json` files for other commands.

## General rules

- Keep `rules/` limited to enduring constraints shared across features or modules
  in each file's scope. Keep feature-specific behavior, component dimensions,
  command catalogs, and fix or verification history in their owning code,
  configuration, or documentation. State policy without duplicating component values or
  regression-check procedures maintained there.
- When updating rules, consolidate semantic overlap and replace obsolete wording.
  A local fix does not automatically become a rule; retain only the shared,
  enduring constraint it establishes.
- Keep files that serve as module indexes or aggregation roots limited to module
  declarations, API re-exports, and dependency or composition wiring. Put product
  and domain behavior in the modules they expose.

## SiYuan integration

- Keep the host-provided `siyuan` module external. Bundle other runtime dependencies
  for the SiYuan renderer. Keep build output separate from live workspaces.
- Keep styles and portal content within the owning tab's shadow root. Use shared
  semantic theme tokens for consistent visuals across SiYuan themes.
- Release each tab's React root and resources on tab destruction and plugin unload.
