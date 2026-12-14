# Getting Started

## Requirements

- [Obsidian](https://obsidian.md) (recent version)
- The Obsidian CRM plugin (this repo)

## Installation

### Via BRAT (recommended)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) from the Community plugins.
2. Open the command palette → **BRAT: Add a beta plugin for testing**.
3. Enter the repository: `lasagne20/obsidian-CRM`.
4. Enable **CRM** in Settings → Community plugins.
5. Updates: **BRAT: Check for updates to all beta plugins**.

### Manual

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/lasagne20/obsidian-CRM/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/obsidian-CRM/`.
3. Enable the plugin in Settings → Community plugins.

## First steps

The plugin turns markdown notes into structured records. Two ingredients:

1. **YAML class definitions** in the config folder (default: `config/` at the vault root — see the plugin settings to change it). Each file defines a class: its properties and how they are displayed.
2. **Your notes** — any note with a `classe:` frontmatter property matching a class becomes a record, rendered with the class display instead of the raw frontmatter.

### 1. Define a class

Create `config/Person.yaml`:

```yaml
className: "Person"
classIcon: "user"

properties:
  email:
    type: "EmailProperty"
    title: "Email"
    icon: "mail"
  phone:
    type: "PhoneProperty"
    title: "Phone"
    icon: "phone"

display:
  items:
    - type: line
      items:
        - type: property
          name: email
        - type: property
          name: phone
```

Reload the interface (`Ctrl+R`) — the plugin reloads YAML configurations on reload.

### 2. Create a record

`Ctrl+P` → **CRM: Create new...** → pick a class. The record is created at the right place, with the class frontmatter.

### 3. Add data sources (optional)

Bulk data lives as JSON in `config/data/`:

```yaml
data:
  - file: data/schools.json
    dynamic: false
```

Entries without a note appear in **data tables** on related pages, with a *Create record* button that materializes them on demand. See the [Markdown CRM docs](https://github.com/lasagne20/Markdown-CRM/tree/main/docs) for the full configuration reference.

## Try the example vault

The repository includes a ready-to-use demo vault with fictional data: see [`example-vault/`](../example-vault/README.md). It covers maps, data tables, timelines, conditional tabs and automatic filing, with a scripted [scenario](../example-vault/SCENARIO.md).

## Where to go next

- [User Guide](./User-Guide.md) — the interface in detail
- [Example Vault Walkthrough](./Example-Vault.md)
- [FAQ](./FAQ.md)
