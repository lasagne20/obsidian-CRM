# Scenario — Guided Tour (Shot List)

A scripted walkthrough of the example vault, ordered for screenshots and screen recording. Each step names the file to open, what to show, and what to capture.

---

## 1. The county page — map and data tables

Open `Places/Alder Valley/Alder Valley.md`.

- **Map**: the five towns plotted from `places.geo.json` coordinates. Zoom/pan to show interactivity.
- **Towns tab**: the *data table* listing towns that have no record yet — "Data" badge, dotted borders, muted rows.
- **Capture**: full page (map on top, tabs below).

## 2. Create a town from data

Still on the county page, on the *Towns* tab:

- Click **Create record** on the `Mapleford` row.
- The town record is created, opens, and is filed under `Places/Alder Valley/Mapleford/`.
- **Capture**: the button click + the freshly opened record (show the folder path in the file explorer).

## 3. A town page — organizations

Open `Places/Alder Valley/Brookside/Brookside.md`, tab **Organizations**:

- The *real* table shows `Brookside Primary School` (a created record).
- The **Schools** data table below lists the remaining `schools.json` entries; the **Libraries** data table lists `libraries.json` entries.
- **Capture**: both tables in frame — one record-based, one data-based.

## 4. Create an organization from data

On the same tab, click **Create record** on `Fernwood Public Library`:

- The record is created with its data (address, phone, email), filed under the Fernwood town — which **does not exist yet** as a record.
- Watch the file explorer: the Fernwood folder appears automatically (parent materialization).
- **Capture**: before/after of the file explorer + the opened record.

## 5. An organization page — timeline journal

Open `Places/Alder Valley/Brookside/Orgs/Brookside Primary School/Brookside Primary School.md`, tab **Outreach**:

- The journal merges: the school's own entries, its people's entries (write-back), and the completed activity (amber *Activity* row).
- **Capture**: the timeline with the three sources visible — point out the `_source` column.

## 6. The council page — conditional Delegates tab

Open `Places/Alder Valley/Orgs/Alder Valley Council/Alder Valley Council.md`:

- Tabs: Outreach, People, Activities, **Delegates** (present because the council's `relation` contains `partner`).
- **Delegates** tab: the table shows `Tom Weaver` (a created delegate — his first role is the town, not the council, so he is a delegate, not staff), and the data table lists `Priya Nair` (no record yet).
- For contrast, open `Brookside Primary School`: no **Delegates** tab at all.
- **Capture**: both pages side by side — with and without the conditional tab.

## 7. Create a delegate — parent materialization again

On the council's **Delegates** tab, click **Create record** on `Priya Nair`:

- Her first role targets `Mapleford` — already created in step 2, so she is filed under `Places/Alder Valley/Mapleford/People/`.
- **Capture**: the click, then the file explorer showing her placement.

## 8. A person page

Open `Places/Alder Valley/Brookside/People/Tom Weaver.md`:

- **Profile** tab: the roles list (two roles: town + council), each removable/editable.
- **Outreach** tab: his journal.
- **Capture**: the roles display.

## 9. Activities

Open the school's **Activities** tab, then the activity record:

- Filter and sort the columns (status select, date).
- Change the activity status to `Invoiced`: the amber row appears in the school's timeline as an *Activity*.
- **Capture**: the table filters + the timeline update.

## 10. Search and creation

- `Ctrl+P` → **CRM: Create new...** → pick `Activity`, fill the prompted properties.
- Show the record appearing in the right folder immediately.

---

## Screenshot checklist

| # | Topic | Where |
|---|---|---|
| 1 | Map widget | Alder Valley |
| 2 | Data tables | Alder Valley / Brookside |
| 3 | Create record button | any data table |
| 4 | Folder-note filing | file explorer |
| 5 | Timeline (3 sources) | Brookside Primary School |
| 6 | Conditional tab | Alder Valley Council vs school |
| 7 | Parent materialization | Fernwood or Mapleford |
| 8 | Roles (ObjectProperty) | Tom Weaver |
| 9 | Table filters/sorting | Activities tab |
| 10 | Create flow modal | Ctrl+P |
