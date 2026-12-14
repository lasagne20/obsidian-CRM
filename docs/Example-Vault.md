# Example Vault Walkthrough

The [`example-vault/`](../example-vault/README.md) is a fictional CRM for the **Valley Education Trust**, a nonprofit developing education partnerships across a fictional English county (Alder Valley). Everything is invented — safe to publish and record.

## The model

| Class | Role | Parent / filing |
|---|---|---|
| `Place` | County and towns, with coordinates | `parent` property → folder notes under `Places/` |
| `Organization` | Any organization | `place` property → `Orgs/` under the place |
| `School`, `Library` | Extend `Organization`, add their JSON data | inherited |
| `Person` | People with roles (mayor, councillor, head...) | `roles` property → `People/` under the first role's organization |
| `Officer` | Trust account managers | default folder `Officers/` |
| `Activity` | Workshops and events | `organization` property → `Activities/` under the organization |

## Data sources

- `places.geo.json` — the county + five towns with coordinates (feeds the map)
- `schools.json`, `libraries.json` — organizations per town (feed the data tables)
- `leaders.json` — mayors and council delegates with their roles

## What to look at

1. **`Places/Alder Valley/Alder Valley.md`** — the county page: map of the towns, data table of towns without records, organizations table (children, subclasses included).
2. **`.../Brookside/Brookside.md`** — a town page: its organizations, its people, and the schools/libraries data tables.
3. **`.../Orgs/Brookside Primary School/`** — a record created from data, with an outreach timeline merging three sources, and a filed activity.
4. **`.../Orgs/Alder Valley Council/Alder Valley Council.md`** — the partner organization: the conditional **Delegates** tab (its delegates hold a role here *and* in their town; the data table lists leaders without records — creating one also materializes their town if needed).
5. **`.../People/Tom Weaver.md`** — a delegate with two roles, his own outreach journal.

## Follow the scenario

[`example-vault/SCENARIO.md`](../example-vault/SCENARIO.md) is a step-by-step shot list: what to open, what to click, what to capture. Screenshots for the docs and README should be taken from this vault so they stay consistent and person-free.
