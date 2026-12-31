# Markdown CRM

[![GitHub release (latest by date)](https://img.shields.io/github/v/release/lasagne20/obsidian-CRM?style=for-the-badge)](https://github.com/lasagne20/obsidian-CRM/releases/latest)
[![GitHub all releases](https://img.shields.io/github/downloads/lasagne20/obsidian-CRM/total?style=for-the-badge&color=success)](https://github.com/lasagne20/obsidian-CRM/releases)
[![GitHub Repo stars](https://img.shields.io/github/stars/lasagne20/obsidian-CRM?style=for-the-badge)](https://github.com/lasagne20/obsidian-CRM/stargazers)
[![License](https://img.shields.io/github/license/lasagne20/obsidian-CRM?style=for-the-badge)](LICENSE)

![Plugin Screenshot](images/image.png)

> **An advanced Obsidian plugin for customer relationship management with a fully configurable dynamic class system.**

Turn your Obsidian vault into a powerful, offline-first CRM. Manage contacts, organizations, places, projects and activities with a rich adaptive interface — everything stored in plain markdown files, driven by simple YAML configuration.

Built on the [Markdown CRM](https://github.com/lasagne20/Markdown-CRM) library.

## 🎬 Demo video

[![Demo video](https://img.youtube.com/vi/BfrB-P_8dOk/0.jpg)](https://youtu.be/BfrB-P_8dOk)

A full walkthrough of the plugin: class configuration, records, timelines, data tables and smart filing. Also available in the docs: [Getting Started](docs/Getting-Started.md).

## ✨ Key Features

### 🏗️ Dynamic Class System
- **YAML configuration** — define your own classes (Person, Organization, Town, Project...) without code
- **Rich property types** — 15+ types: Email, Phone, Link, File, MultiFile, Select, Rating, Date, Address, Object lists, computed Formulas...
- **Class inheritance** — classes can `extend` others and reuse their properties, parents and display
- **Automatic validation** — emails, URLs and formats checked in the interface

### 🌐 External Data Integration
- **JSON data sources** — bulk import datasets (places, schools, organizations...) listed as *data tables*
- **Create-on-demand** — materialize a JSON entry into a real record with one click, automatically filed and enriched
- **Merge** — fold a data entry into an existing record
- **Geographic data** — hierarchical places with map widgets

### 📁 Smart Filing
- **Folder notes** — each record gets its own folder; children are filed automatically under their parent
- **Automatic sorting** — records move to the right folder on creation and on parent change
- **Parent materialization** — creating a child whose parent has no record yet creates the parent from data

### 🎨 Rich Interface
- **Configurable displays** — lines, columns, tabs (with per-tab visibility conditions), folds, tables, timelines, maps, charts, agenda calendars, kanban boards
- **Dynamic tables** — filter, sort and total related records; subclasses included
- **Agenda** — multi-view calendar (month/week/list) of dated records or object-property entries, event colors from select options
- **Kanban** — drag & drop pipeline boards: columns by state (following the source filter) or by date ranges, cards sorted by date
- **Timeline journals** — merge contact history from the record and its related contacts, with write-back
- **Process buttons** — object lists carry global header buttons (next to `+`) and per-row buttons that launch configured processes with the row as context
- **Processes** — automated actions on create/update (auto-typing, renaming, class switching)
- **Rename-safe links** — when a file is renamed, wikilinks inside object entries (clients, funders, contact posts...) are rewritten automatically, including partial and name-only links

### 🔌 Integrations (YAML-declared, opt-in)
- **Invoicing — IpaidThat** — generate a quote from a record: customer validated against the French companies registry (SIRET), line editor with per-line descriptions and an editable global discount, live preview, and **write-back** of the validated amounts and record state into the frontmatter
- **Company registry lookup** — live search of the French companies registry (api.gouv.fr) to pick and validate the customer
- **Contact emails** — quote emails prefilled from the linked contact records

### 🔍 Search & Navigation
- **Smart search modal** — multi-field suggestions across all classes
- **Hierarchical navigation** — parent/children links everywhere
- **Backlinks-friendly** — everything is plain `[[wikilinks]]`

## 📦 Installation

### From the Community store (recommended)

1. Settings → **Community plugins** → Browse → search **Markdown CRM**
2. Install and enable
3. To update later: **Check for updates** in the Community plugins tab

### Via BRAT (betas between releases)

1. Install the [BRAT plugin](https://github.com/TfTHacker/obsidian42-brat)
2. In BRAT: **Add Beta plugin** → `lasagne20/obsidian-CRM`
3. Enable **CRM** in Settings → Community plugins
4. To update later: **BRAT: Check for updates to all beta plugins**

### Manual

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/lasagne20/obsidian-CRM/releases/latest)
2. Copy them into `.obsidian/plugins/obsidian-CRM/`
3. Enable the plugin in Settings → Community plugins

## 🚀 Quick Start

1. **Configure** — the plugin reads YAML class definitions from the config folder set in its settings (default: `Config/`), and JSON data from its `data/` subfolder
2. **Create your first class** — see the class configuration guide in the [Markdown CRM docs](https://github.com/lasagne20/Markdown-CRM/tree/main/docs)
3. **Create records** — `Ctrl+P` → **CRM: Create new...**, pick a class, fill the prompted properties

### Try it with the example vault

The repository ships a ready-to-use **example vault** (`example-vault/`) — a fictional "Valley Education Trust" CRM with places, schools, partners and outreach history. Open it in Obsidian, install the plugin, and follow [`example-vault/SCENARIO.md`](example-vault/SCENARIO.md) for a guided tour.

📖 **Documentation**
- [Getting Started](docs/Getting-Started.md) — installation and first steps
- [User Guide](docs/User-Guide.md) — the interface in detail
- [Example Vault Walkthrough](docs/Example-Vault.md) — the demo scenario explained
- [FAQ](docs/FAQ.md)
- [Markdown CRM library docs](https://github.com/lasagne20/Markdown-CRM/tree/main/docs) — YAML configuration reference

## ⚙️ How It Works

```
Your vault/
├── Config/            ← YAML class definitions (Person.yaml, Organization.yaml...)
│   └── data/          ← JSON data sources
├── Records/           ← your markdown records, auto-organized in folder notes
└── .obsidian/plugins/obsidian-CRM/
```

A minimal class:

```yaml
# Config/Person.yaml
className: "Person"
classIcon: "user"

properties:
  email:
    type: "EmailProperty"
    title: "Email"
  phone:
    type: "PhoneProperty"
    title: "Phone"

display:
  items:
    - type: line
      items:
        - type: property
          name: email
        - type: property
          name: phone
```

Every record is a plain markdown file with a YAML frontmatter — no lock-in, no database.

## 💻 Desktop only

The plugin runs on desktop only. Optional integrations rely on Node.js and local servers (see below), which are unavailable on mobile.

## 🌐 Network usage

The plugin is offline-first: your records live entirely in your vault. Optional features make network or local-server calls, all opt-in and user-configured:

- **AI assistance (Ollama)** — calls the Ollama API at the URL you configure (local by default). Nothing is sent anywhere else.
- **Web search (AI chat)** — the AI chat view can query DuckDuckGo when you ask it to search.
- **Thunderbird bridge** — an optional local HTTP server (localhost only) that the bundled Thunderbird extension calls to send emails.
- **Address geocoding (Nominatim)** — only when a map cannot locate a record from its linked places; the address is geocoded online as a last resort and results are cached for the session.
- **Company registry (api.gouv.fr)** — looked up when you search a company in the quote flow's SIRET validation screen.
- **Invoicing (IpaidThat)** — your own account, called when you generate or validate a quote.

No telemetry, no analytics, no remote code.

## 🛠️ Development

```bash
npm install
npm run build     # esbuild → main.js
```

The plugin embeds the [markdown-crm](https://github.com/lasagne20/Markdown-CRM) library. Library changes are released through the plugin's versioned releases (see CHANGELOG).

## 📄 License

MIT — see [LICENSE](LICENSE).
