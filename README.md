# pixsofixerplugin

Unified Pixso/Figma plugin sources for DSL encode/decode workflows.

## Architecture (experimental branch)

The repository now has a single source of truth for plugin runtime files:

- `shared/unified_code.js` — shared plugin logic (encode/decode + message handling)
- `shared/unified_ui.html` — shared UI markup

Platform files are generated from these shared sources:

- `pixso_code.js`
- `figma_code.js`
- `pixso_ui.html`
- `figma_ui.html`

## Sync workflow

After changing shared files, run:

```bash
./scripts/sync-plugin-files.sh
```

This keeps platform-specific files in sync and prevents Pixso/Figma drift.

> Current manifests stay separate (`pixso_manifest.json` / `figma_manifest.json`) because `editorType` differs per host.
