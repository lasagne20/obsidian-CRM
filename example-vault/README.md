# Example Vault — Valley Education Trust

A small, fully fictional CRM vault demonstrating the Obsidian CRM plugin. All names, places and data are invented — safe to publish, screenshot and record.

## What it demonstrates

- **Dynamic classes** configured in YAML (`config/*.yaml`): `Place`, `Organization`, `School`, `Library`, `Person`, `Officer`, `Activity`
- **Class inheritance**: `School` and `Library` extend `Organization` and only add their JSON data
- **JSON data sources** (`config/data/`): towns with coordinates, schools, libraries, community leaders
- **Data tables**: entries without records, with *Create record* and *Merge* buttons
- **Folder-note filing**: records organized automatically under their parent (`Orgs/`, `People/`, `Activities/`)
- **Parent materialization**: creating a leader whose town has no record yet creates the town
- **Timeline journals**: outreach history merged from the organization, its people and its completed activities
- **Per-tab conditions**: the *Delegates* tab only appears on partner organizations
- **Map widget**: the towns plotted from their coordinates

## How to open

1. Copy this `example-vault/` folder anywhere on your disk (or clone the repo).
2. Open the folder as a vault in Obsidian (**Open folder as vault**).
3. Install the plugin:
   - via [BRAT](https://github.com/TfTHacker/obsidian42-brat): add `lasagne20/obsidian-CRM` as a beta plugin, or
   - manually: copy `main.js`, `manifest.json` and `styles.css` from the [latest release](../releases) into `.obsidian/plugins/obsidian-CRM/` of this vault.
4. Enable **CRM** in Settings → Community plugins. The default config folder (`config/`) is used, no settings to change.
5. Reload the interface (`Ctrl+R`) and open the **Alder Valley** note.

## Layout

```
config/            YAML classes + JSON data (read by the plugin)
Places/            records, auto-organized in folder notes
Officers/          account officers
```

## Guided tour

Follow [SCENARIO.md](SCENARIO.md) for a step-by-step walkthrough — designed as a shot list for screenshots and video captures.
