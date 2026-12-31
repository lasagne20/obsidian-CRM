// Replicates the Obsidian community plugin scanner's lint for recently submitted
// plugins (newest layer of https://github.com/obsidianmd/eslint-plugin — see
// "Community plugin scanner configuration" in its docs).
//
// Severity model, like the scanner:
//   error   -> submission blockers and security findings (release gate fails)
//   warning -> advisory findings (shown, do not block)
//
// Kept in scripts/lint/ with its own toolchain (ESLint 9 + typescript-eslint 8 +
// eslint-plugin-obsidianmd) so the plugin build/test dependencies stay untouched.
// Run from the plugin root via `npm run lint` (scripts/lint/run.mjs picks a suitable Node).
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

// Rules the scanner keeps at error for recently submitted plugins.
const SCANNER_ERRORS = new Set([
    // Security-critical
    "no-eval",
    "no-unsanitized/method",
    "no-unsanitized/property",
    "obsidianmd/regex-lookbehind",
    "obsidianmd/no-forbidden-elements",
    // eslint-comments (newest scanner layers)
    "eslint-comments/no-unlimited-disable",
    "eslint-comments/require-description",
    "eslint-comments/disable-enable-pair",
    "eslint-comments/no-restricted-disable",
    // obsidianmd submission blockers (newest scanner layer)
    "obsidianmd/settings-tab/no-manual-html-headings",
    "obsidianmd/settings-tab/no-problematic-settings-headings",
    "obsidianmd/sample-names",
    "obsidianmd/no-sample-code",
    "obsidianmd/platform",
    "obsidianmd/no-plugin-as-component",
    "obsidianmd/detach-leaves",
    "obsidianmd/no-static-styles-assignment",
    "obsidianmd/no-view-references-in-plugin",
    "obsidianmd/no-unsupported-api",
]);

// The scanner downgrades every non-security rule to warn (advisory); rules that
// are off in the recommended config stay off. Options are preserved.
const downgradeToWarn = (blocks) =>
    blocks.map((block) => {
        if (!block.rules) return block;
        const rules = {};
        for (const [name, value] of Object.entries(block.rules)) {
            const severity = Array.isArray(value) ? value[0] : value;
            if (severity === "off" || SCANNER_ERRORS.has(name)) {
                rules[name] = value;
            } else {
                rules[name] = Array.isArray(value) ? ["warn", value[1]] : "warn";
            }
        }
        return { ...block, rules };
    });

export default defineConfig([
    globalIgnores([
        // Bundled / minified build output
        "main.js",
        "**/*.min.js",
        "**/{dist,build,out,release}/**/*.{js,cjs,mjs,jsx}",
        // Dependencies and build output
        "node_modules",
        "**/node_modules",
        "dist",
        "build",
        "pkg",
        // Vault content
        ".obsidian",
        "**/.obsidian/**",
        "test-vault",
        "example-vault/**",
        "data/**",
        // Build scripts
        "esbuild.config.mjs",
        "version-bump.mjs",
        // Test files and utilities
        "**/*.test.*",
        "**/*.tests.*",
        "**/*.spec.*",
        "**/*.specs.*",
        "**/test/**",
        "**/tests/**",
        "**/__tests__/**",
        "**/mocks/**",
        "**/__mocks__/**",
        "**/testUtils**",
        // Non-.ts/.js source extensions
        "**/*.cjs",
        "**/*.mjs",
        "**/*.cts",
        "**/*.mts",
        // Utility scripts, docs, localization
        "**/vite*",
        "**/scripts/**",
        "**/docs/**",
        "**/i18n/**",
        "**/i18next/**",
        "**/locale/**",
        "**/locales/**",
        "**/translations/**",
        "**/l10n/**",
        // CI/automation and e2e tests
        ".pnpm-store",
        "automation/**",
        "**/e2e/**",
        "**/e2e-tests/**",
        "**/*.e2e.*",
        "**/wdio.conf.*",
        "**/wdio.*.conf.*",
        "**/playwright.config.*",
        // Build, test and lint tool configs
        "**/{astro,babel,commitlint,docusaurus,esbuild,eslint,jest,oxlint,postcss,prettier,rolldown,rollup,stylelint,svelte,tailwind,tsdown,tsup,uno,webpack}.config.*",
        "**/{eslint,jest}.*.config.*",
        "**/jest.setup.*",
        "**/.{babelrc,eslintrc,mocharc,prettierrc}.*",
        // Release assets
        "github-release/**",
        "release/**",
        "coverage/**",
    ]),

    {
        // Type-aware rules need the TypeScript project. The scanner uses
        // projectService with the plugin root as tsconfigRootDir.
        languageOptions: {
            parserOptions: {
                projectService: true,
            },
        },
    },

    ...downgradeToWarn(obsidianmd.configs.recommended),

    {
        // Security — implied eval reported once per call: the core rule in
        // JavaScript, typescript-eslint's in TypeScript (the recommended config
        // turns the core rule off there).
        files: ["**/*.{js,cjs,mjs,jsx}"],
        rules: { "no-implied-eval": "error" },
    },
    {
        files: ["**/*.{ts,cts,mts,tsx}"],
        rules: { "@typescript-eslint/no-implied-eval": "error" },
    },

    {
        // Rules the scanner disables outright (it handles them separately, or
        // they produce too many false positives at scale).
        files: ["**/*.{ts,cts,mts,tsx,js,cjs,mjs,jsx}"],
        rules: {
            "no-undef": "off",
            "@typescript-eslint/restrict-template-expressions": "off",
            "@typescript-eslint/no-base-to-string": "off",
            "import/no-unresolved": "off",
            "obsidianmd/ui/sentence-case": "off",
            "obsidianmd/ui/sentence-case-json": "off",
            "obsidianmd/ui/sentence-case-locale-module": "off",
        },
    },

    {
        // The scanner validates the manifest and license itself.
        files: ["manifest.json"],
        rules: { "obsidianmd/validate-manifest": "off" },
    },
    {
        files: ["LICENSE", "LICENSE.md", "LICENSE.txt"],
        rules: { "obsidianmd/validate-license": "off" },
    },

    {
        // The scanner honours disable comments but does not report unused ones.
        linterOptions: {
            reportUnusedDisableDirectives: "off",
            reportUnusedInlineConfigs: "off",
        },
    },
]);
