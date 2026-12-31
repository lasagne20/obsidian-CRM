# markdown-crm — Instructions projet

Plugin Obsidian (dossier local `markdown-crm`, repo GitHub `lasagne20/obsidian-CRM`) consommant la bibliothèque `markdown-crm`.
Entry point `main.ts` (class `CRM extends Plugin`), settings in `settings.ts`, Obsidian adapter in `src/App.ts`.

## Language conventions (mandatory for every new feature)

- **User-facing strings** (command names, notices/toasts, settings labels, modal titles/buttons/placeholders/tooltips, menus, view titles) ALWAYS go through `src/i18n/`:
  ```ts
  import { t } from 'src/i18n';            // from src/**: import { t } from '../i18n';
  t('area.key')                            // simple
  t('area.key', { count: 3, name: 'X' })   // with {placeholder} interpolation
  ```
  Add the key to BOTH `src/i18n/en.ts` and `src/i18n/fr.ts` — every key must exist in both dictionaries. Key naming: `area.name` in lower camelCase dot notation (`settings.*`, `sendMail.*`, `emailCapture.*`, `aiChat.*`, `ollama.*`, `modals.*`, `menu.*`, ...).
- **English pluralization**: use distinct `...One` / `...Many` keys when a count is interpolated (see `emailCapture.entriesAddedOne/Many`). Never "entry(ies)".
- **Language setting**: `settings.language` is `'auto' | 'en' | 'fr'` (default `'auto'`, follows the Obsidian locale). `setLanguage()` is applied in `loadSettings()` and on settings change. Command names refresh on plugin reload.
- **Code comments**: English only.
- **AI prompts** (system prompts, tool descriptions, model-facing JSON messages in `AgentService`, `EntityExtractor`, `AIChatView`): English, hardcoded (not translated), ending with an instruction to answer in the language of the user's question. `AgentService.claimsAbsence()` intentionally matches BOTH French and English absence phrasings — extend both when touching it.
- **Emojis**: none in command names or UI strings.
- **Command names**: no `CRM:` self-prefix (Obsidian already prefixes with the plugin name), no leading icon.

## Class config resolution

- Default paths for a fresh install: `configPath: "config"`, `templateFolder: "Templates"`. Existing installs keep their `data.json` values.
- `main.ts` `resolveConfigPath()` normalizes a leading `./` and falls back to `config` when the configured folder does not exist. Both the Vault and `loadClassNamesFromConfig()` (which registers the per-class `Open/Create: <Class>` commands) go through it — keep them in sync.

## Named defaults per class (defaultByClass)

- Convention: a property configured with `default: "default<ClassName>"` (e.g. `defaultCommercial`, `defaultOfficer`) resolves to the wikilink of the default file of that class. ANY class name works — never hardcode a list of default names.
- Storage: `settings.defaultByClass` is a map `className -> file name`. Legacy flat fields (`defaultCommercial`, `defaultAnimateur`) are migrated in `loadSettings()`; the library also falls back to them.
- Resolution lives in the library: `resolveNamedDefaultValue()` (`markdown-crm/src/utils/Utils.ts`) — regex `^default([A-Z][A-Za-z0-9]*)$` → `settings.defaultByClass[className]`.
- Settings page: cards are AUTO-DETECTED from the class YAMLs (`main.ts` `loadUsedDefaultClasses()` scans every `defaultValue: "default<X>"` in the config folder, refreshed by the "Reload classes" button). One dropdown per detected class, listing the files of that class. Do NOT add hardcoded default cards.
- To read a default in plugin code: `settings.defaultByClass?.['<Class>']` (see `EmailCaptureModal`).

## Community store lint rules (errors are submission blockers)

- **No default hotkeys** in `addCommand` — users set them in Settings → Hotkeys.
- **`window.setTimeout` / `window.clearTimeout` / `window.setInterval` / `window.clearInterval`** (popout-window compatibility), never the bare globals. Timer fields are typed `number`.
- **No static style assignment** (`el.style.x = ...`, `style.cssText`): use a CSS class in `styles.css` (often toggled via `body` classes for conditional styling — see FileFolderManager folder notes).
- **No dynamically created `<style>` element**: all CSS lives in `styles.css`.
- **Settings headings**: `new Setting(containerEl).setName(...).setHeading()`, never `createEl("h3")`.
- **No direct `innerHTML` assignment** in settings/UI code: `createEl` / `setText` / `append`.
- **`onunload` must not call `detachLeavesOfType`** (resets the user's leaf layout).
- **`minAppVersion` must cover the newest Obsidian API used** (currently 1.4.5: `processFrontMatter`, button `setTooltip`). When adding an API, check its introduction version and raise `minAppVersion` if needed.
- Do not print via `document.write` — load the document with `iframe.srcdoc` and print on `onload`.

## Build & test

- `npm run build` (esbuild) produces `main.js` (gitignored; copied to `release/` for release assets). `npx tsc --noEmit` has known pre-existing errors (lib + DOM lib tweaks) — check only that no NEW error appears on edited files.
- Jest: `npm test` (config `jest.config.js`, `__mocks__/obsidian.ts`).
- `data.json` (vault runtime settings) is gitignored — never commit.
- Verify built output with accent-free markers when grepping `main.js` (esbuild escapes `é` as `\xE9`).

## Lint (community review gate)

- `npm run lint` runs the exact Obsidian community scanner config: `scripts/lint/` holds its own toolchain (ESLint 9 + typescript-eslint 8 + eslint-plugin-obsidianmd, mirroring the scanner's newest layer — errors are submission blockers, everything else is advisory warnings). It needs Node >= 20.19; `scripts/lint/run.mjs` picks one automatically.
- `npm install` in `scripts/lint/` after a fresh clone (root deps untouched).
- Run it before every release. `scripts/create_release.mjs` enforces it: lint errors abort the release, warnings are printed but do not block.
- The old `.eslintrc` at the root is the legacy config (editor tooling only); the release gate and review parity come from `scripts/lint/eslint.config.mjs` alone.

## Release

Version bump + changelog + tag + GitHub release: follow the `release` skill (`.vibe/skills/release`), assets from `release/`. BRAT users update from the GitHub releases.
Release tags have NO "v" prefix (`1.1.3`, not `v1.1.3`) — the Obsidian community store matches the release tag against the manifest version and rejects a "v" prefix.
**MANDATORY: ask the user for explicit validation BEFORE pushing the tag (steps 4-5) and BEFORE creating the GitHub release (step 6).** Never push or release on your own initiative — prepare everything (version bump, changelog, build, release/ assets), then present and wait for the go-ahead.
