# User Guide

How the CRM interface works, item by item. For YAML configuration, see the [Markdown CRM library docs](https://github.com/lasagne20/Markdown-CRM/tree/main/docs).

## Record pages

Opening a note with a recognized `classe:` property renders the class display instead of the raw frontmatter. The page is fully interactive: properties are edited in place and saved to the frontmatter instantly.

Typical layout, top to bottom:

1. **Lines** of properties — labels with icons, each with its own editor (text, select chips, stars, date pickers, link pickers...)
2. **Tabs** — sections like Outreach, People, Activities; a tab can be hidden by conditions
3. The note body below the display

## Property editors

| Type | Editor |
|---|---|
| Text / Email / Phone / Link | Text input with validation and link buttons |
| Select / MultiSelect | Chip buttons, one or several values |
| Rating | Stars |
| Date | Date picker |
| File / MultiFile | Picker modal listing candidate records, with search |
| ObjectProperty | A row per entry, add/remove buttons, per-field editors |
| Formula | Computed value, read-only |

## Tables

Related records in an interactive grid:

- **Column filters** — `Filtrer...` text inputs, `Tous` select dropdowns, date filters
- **Sorting** — clickable headers
- **Totals** — optional count/sum/avg rows
- **Sources** — a class plus a scope: children of the current record (`smartFilter: children`), or condition-based. Subclasses are included: an `Organization` table lists `School` and `Library` records too.

### Data tables

Distinctly styled tables (dotted borders, "Data" badge) listing **JSON entries that have no note yet**. Two actions per row:

- **Create record** — materializes the entry into a note, with its properties, automatically filed under its parent, then opens it.
- **Merge** — folds the entry into an existing record (rename proposal, fields copied, `dataMerged` marker so the entry never comes back).

## Timeline journals

A chronological table of dated entries (an `ObjectProperty` on the record). Beyond the record's own entries:

- **Merged sources** — entries from related records (e.g. each person of the organization), editable in place with **write-back** to their owner.
- **Derived rows** — read-only rows from other classes (e.g. completed activities), highlighted with a custom class (amber by default).
- **Grouped display** — several sources on the same date collapse into clickable names; clicking opens that record on the configured tab.

## Tabs and conditional display

`tabs` split the page into sections. A tab carrying `conditions` disappears entirely when they fail on the current record — e.g. a *Delegates* tab only on partner organizations.

## Maps

The `map` item plots records or data entries with `latitude`/`longitude` properties on an interactive Leaflet map, with popups and custom markers.

## Agenda

The `agenda` item is a multi-view calendar (month / week / list) of dated events. Events are either records (`dateProperty` read on the record) or the **entries of an ObjectProperty** (`source.property`, e.g. each animation of an action):

- **Navigation** — ‹ / Today / › and a view switcher (persisted per vault); files are resolved once, navigation re-renders locally. The week start follows the Obsidian locale.
- **Event customization** — `event.title`: a property of the entry or the record (formulas work — `nom` shows the cleaned file name); `event.color`: the option color of a `SelectProperty` (prefix with `parent.` to read the property on the owning record, e.g. `parent.etat`); `event.icon`.
- **Density** — `maxEventsPerDay` (default 4), extra events collapse into a "+N de plus" line; `listUndated` keeps undated events in an "À planifier" section of the list view.

## Kanban

The `kanban` item organizes records as cards in columns — a sales pipeline or a follow-up board:

- **State columns** (`groupBy: <SelectProperty>`) — one column per option (empty ones included, in option order and colors). When the source conditions filter `groupBy` (`equalsAny`/`equals`), only the filtered values become columns, so dropping a card can never exclude it from the board.
- **Date columns** (`groupBy: date` + `dateBuckets`) — configurable ranges with date keywords (`today`, `startOfWeek`, `endOfWeek+1`...), first matching bucket wins; a bucket with `undated: true` catches records without a date.
- **Cards** — sorted by ascending date within a column; `card.title` (formulas work), `card.subtitle`, `card.badge` (option-colored pill); `maxCards` collapses extras into "+N de plus". Click opens the record (Ctrl = new tab).
- **Drag & drop** — state mode writes the target column into the grouped property; date mode writes a concrete date derived from the bucket (tomorrow for "This week", next Monday for "Later"); an `undated` bucket clears the date. The board re-renders locally, records that cannot be written are left untouched.

## Automatic filing

- Records live in **folder notes**: each record gets a folder named after it; children go into configured subfolders (`Orgs/`, `People/`, `Activities/`...).
- Records are **sorted automatically** at creation and whenever their parent property changes.
- If the parent does not exist as a record yet but exists as a **data entry**, it is materialized automatically — creating a delegate of a town without a note creates the town.

## Commands

- **CRM: Create new...** — pick a class, get prompted for the `populate` properties, record created and filed
- **Refresh object** — re-validates and re-sorts the current record (fixes manually moved files)

## Search

The smart search modal (chips on class pages) suggests records across multiple fields of the selected classes.
