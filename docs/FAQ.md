# FAQ

## Is my data locked in?

No. Everything is plain markdown notes with YAML frontmatter and `[[wikilinks]]`. Disable the plugin and the notes remain fully usable in Obsidian.

## Where do YAML configurations live?

In the config folder (default `config/` at the vault root), set in the plugin settings. JSON data sources go in `config/data/` and are referenced from the class YAML. Changes to YAML require an interface reload (`Ctrl+R`).

## A note renders as raw frontmatter instead of a record

Check that its `classe:` frontmatter value matches an existing class name (or an alias), and that the class YAML parses. Reload with `Ctrl+R`.

## A created record is in the wrong folder

Records are filed under their parent (a parent property pointing to another record). Use the **Refresh object** command on the record to re-sort it. If the parent does not exist as a record, it is looked up in the class data and materialized automatically; if there is no data entry either, the record stays where it was created.

## A table shows (0) rows but the records exist

Check the source: `smartFilter: children` lists records filed under the current record's folder **or** carrying a parent link to it. Condition-based sources evaluate on each candidate — see the condition docs in the [Markdown CRM library](https://github.com/lasagne20/Markdown-CRM/tree/main/docs/Condition-System.md). Note that a `class` source also accepts subclasses (`School`, `Library` extend `Organization`).

## The `current` keyword does not match in my condition

`current` matches values containing a link to the current record (`[[...]]`). On a plain-text field, use the literal value instead.

## How do data tables decide which entries to show?

By default, entries whose `parent` field equals the current record's name. `source.conditions` replaces that filter with the standard condition engine. Entries with an existing record or a `dataMerged` marker are omitted.

## Timeline entries from my people do not appear

The timeline source must set `property` (the people's journal property) for entries to be read and written back; without it, each person contributes one derived row instead. Conditions on the source filter which people are included.

## How do I add a new class?

Add a YAML file in the config folder, reload (`Ctrl+R`), create records with `Ctrl+P` → **CRM: Create new...**. See the [Markdown CRM docs](https://github.com/lasagne20/Markdown-CRM/tree/main/docs) for all configuration options.

## How do I update the plugin?

With BRAT: **BRAT: Check for updates to all beta plugins**. Manually: download the three files from the latest release and replace them, then reload.
