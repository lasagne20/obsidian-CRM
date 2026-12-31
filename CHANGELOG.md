# Changelog

All notable changes to the Obsidian CRM Plugin will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.1] - 2026-12-31

### 🐛 Fixed
- **Validation du store communautaire** : correction des deux erreurs bloquantes du scanner Obsidian — les titres des outils d'intégration des réglages passent par `Setting.setHeading()` (plus de `h3` manuel), et la hauteur du textarea de description d'une ligne du devis utilise `setCssProps` (plus d'affectation directe `style.height`).

### 🔄 Changed
- **Lint** : `npm run lint` réplique la configuration exacte du scanner communautaire (toolchain isolée dans `scripts/lint/` : ESLint 9 + typescript-eslint 8 + eslint-plugin-obsidianmd) ; `scripts/create_release.mjs` refuse désormais de publier une release si le lint produit une erreur, et affiche les warnings.

## [1.2.0] - 2026-12-31

### ✨ Added
- **Génération de devis (IpaidThat)** : flux complet piloté par la config — écran de validation du client avec SIRET et **recherche live au registre des sociétés** (api.gouv.fr), éditeur de lignes (descriptions auto-extensibles, quantité, unité, TVA), **remise globale éditable** (libellé + pourcentage ou montant, totaux HT/TVA/TTC recalculés en direct), aperçu, puis **write-back à la validation uniquement** : montants définitifs écrits dans les entrées de la fiche (financeur sélectionné, premier partenariat vide pour un co-financement) et règles scalaires (ex : état → « Devis envoyé »).
- **Boutons de process sur les ObjectProperty** : `entryButtons` (un bouton par rangée, l'entrée cliquée expose `{entry.champ}` au process) et `headerButtons` (bouton global dans l'en-tête, juste après le « + »).
- **Emails des contacts pré-remplis** dans le devis (fiches Personne liées au financeur sélectionné).
- **Liens résistants aux renommages** : quand une fiche est renommée, tous les wikilinks qui pointent vers elle sont réécrits dans tout le vault — y compris ceux imbriqués dans les entrées d'ObjectProperty (clients, financeurs, postes...) qu'Obsidian ne met pas à jour. Chemins complets, partiels et nom seul ; alias préservé.
- **Sélection du profil de facturation** dans les réglages (profils d'expédition de l'outil de facturation).
- **Documentation** : README (bloc Intégrations, usages réseau à jour), User-Guide (flux devis, résolution des positions sur les cartes, boutons, liens), référence `IntegrationAction` et déclencheur `onButton` dans la doc de la lib.

### 🐛 Fixed
- **Marqueurs de carte** : la position se résout d'abord par la chaîne de Lieux hors-ligne (fichier léger, remontée `.parent`) ; le géocoding de l'adresse n'intervient qu'en dernier recours et ses résultats sont **mis en cache pour la session** (plus d'appels Nominatim répétés à chaque rendu). Corrige les marqueurs projetés sur le centroïde du département quand le client n'est pas une commune (ex : institution rattachée à une communauté de communes).
- **Création** : les suggestions « Créer : » sont dédupliquées contre **tous** les fichiers du vault — une fiche existante exclue du picker par ses conditions ne réapparaît plus en proposition, terminant les fiches doublons au nom identique.
- **Fusion d'une entrée data** : le prompt de renommage propose le **nom actuel de la fiche** (OK tel quel = garder le nom) au lieu du nom de la donnée.
- **Modal devis** : résolution du client multi-financeurs (conteneur + champ) ; visibilité des descriptions et de la boîte des totaux ; champ template élargi.
- **Styles** : les règles `button.mod-cta` sont scopées aux conteneurs du plugin — le plugin ne re-style plus tous les boutons CTA de l'application (modales cœur, réglages, autres plugins).

### 🔄 Changed
- Lib `markdown-crm` embarquée mise à jour : entryButtons/headerButtons, writeBack (montants + scalaire, `firstEmpty`, arithmétique inline dans les placeholders), recherche d'entreprise live, remise globale et descriptions de ligne dans `generateQuote`, `updateLinksOnRename`, ordre des fallbacks de position + cache de géocoding, dédoublonnage des suggestions de création.
- Le tag de release reste strictement égal à la version du manifest (sans préfixe « v ») ; `scripts/create_release.mjs` (fallback Node) remplace le script Python pour la création de la release GitHub.

## [1.1.8] - 2026-12-27

### 🐛 Fixed
- **Agenda / Kanban** : décodage des wikilinks dans les titres et sous-titres (`[[Fiche.md|Alias]]` affiche l'alias au lieu du lien brut) — mise à jour de la dépendance `markdown-crm`.
- **Lint CSS (store)** : le commentaire d'en-tête de la section Agenda avait perdu sa ligne d'ouverture `/*` (styles.css:4040) : tout le bloc était parsé comme du CSS invalide et bloquait la validation de mise en production.

## [1.1.7] - 2026-12-22

### ✨ Added
- **Widget Agenda** : calendrier multi-vues (mois / semaine / liste) des fiches ou des entrées d'une ObjectProperty (ex : animations des Actions). Navigation locale, premier jour de semaine selon la locale, `maxEventsPerDay` + « +N de plus », titres par propriété (formules incluses, ex : `nom`).
- **Widget Kanban** : colonnes par état (options du SelectProperty) ou par créneaux de dates (`dateBuckets` : En retard / Aujourd'hui / Cette semaine...), cartes triées par date, badge coloré, `maxCards` + « +N de plus ». Les colonnes suivent le filtre de la source (`equalsAny`/`equals`) : un glisser-déposer ne peut jamais faire sortir une carte du pipeline.
- **Drag & drop kanban** : mode état écrit la nouvelle valeur ; mode date écrit une date concrète (demain pour « Cette semaine », lundi suivant pour « Plus tard », effacement pour « Sans date »). Re-rendu local, fiches non modifiables ignorées sans erreur.
- **Création contextuelle** : les entrées `populate` avec `context: current` pré-remplissent le modal avec la note courante (chaîne de fallback configurable), raccourci clavier pour ajouter une tâche/personne directement au projet/institution courant.

### 🐛 Fixed
- **Recherche** : pertinence en premier pendant la frappe (le tri par date ne sert plus qu'à départager les égalités) ; requête vide = tri par date seul.
- **Recherche** : plus d'option « Create: X » quand la requête correspond exactement à un fichier existant.
- **Recherche** : préfixe de création localisé (« Créer : » en français) via le dictionnaire i18n, sur toute la chaîne (modal, multi-sélection, création).
- **Bouton Reload** : initialise complètement le vault (registres one-shot, configs relues) au lieu de doubler les écouteurs.
- **Titre des événements agenda** : les propriétés calculées (`FormulaProperty`, ex : `nom` sans le préfixe « date - Action - ») sont résolues via `property.read()`, comme les colonnes de table.

### 🔄 Changed
- Résolution de valeur partagée (`resolvePropertyValue`) entre agenda, tables et widgets number : métadonnée puis formule, plus de duplication.

## [1.1.6] - 2026-12-19

### 🧹 Lint cleanup (store review)
- `createEl`/`createDiv`/`createSpan` helpers instead of `document.createElement`.
- Deletion now goes through `FileManager.trashFile()` — respects the user's "deleted files" setting (files and merged folders go to the trash instead of being force-deleted).
- Removed unnecessary type assertions and `TFolder` casts (narrowed with `instanceof` / type predicates).
- Removed ~40 debug `console.log` calls and empty leftover blocks.
- Removed unused catch bindings and variables.

## [1.1.5] - 2026-12-19

### 🏪 Community store compliance
- `minAppVersion` raised to 1.7.2: the plugin uses `Workspace.revealLeaf()` (1.7.2) and `Vault.getAllFolders()` (1.6.6).

## [1.1.4] - 2026-12-19

### 🏪 Community store compliance (source code review)
- `minAppVersion` raised to 1.4.5: the plugin uses APIs introduced after 0.15.0 (`processFrontMatter`, button tooltips, string overloads of `getLeaf`).
- Settings page: headings rendered with `Setting.setHeading()` (consistent UI), loaded-classes info block moved to a CSS class, no direct `innerHTML` assignment.
- Custom display: the hidden metadata container now uses a CSS class instead of a static style assignment; the print fallback iframe too (and prints via `srcdoc` instead of `document.write`).
- Folder notes: styles shipped in `styles.css` and toggled via body classes instead of a dynamically created `<style>` element.
- `onunload` no longer detaches the AI chat view leaves (the view reopens where the user left it).
- Removed the default hotkeys (Ctrl+M, Ctrl+T): set them in Settings → Hotkeys (default hotkeys conflict with existing ones).
- Popout-window compatibility: `window.setTimeout` / `window.clearTimeout` / `window.setInterval` / `window.clearInterval` everywhere.

### 🧹 Cleanup
- Removed the dead "Data file" setting (data sources are configured in the class YAMLs).
- Removed a no-op "Create a note for this folder" command.
- Removed obsolete files (old zips, styles backup).

## [1.1.3] - 2026-12-19

### 🏷️ Plugin ID: `markdown-crm`
Store submission requirements: the plugin ID must be lowercase, hyphen-separated and must not contain "Obsidian". The ID changed from `obsidian-CRM` to `markdown-crm`.
- Existing BRAT installs keep working, but Obsidian treats the renamed ID as a new plugin: remove the old one and reinstall (settings in `data.json` need to be re-entered).
- Repository and display name ("Markdown CRM") are unchanged.

## [1.1.2] - 2026-12-19

### ⚙️ Generic named defaults (per class)
- Any class can now have a default record: a property configured with `default: "default<ClassName>"` (e.g. `defaultCommercial`, `defaultOfficer`) resolves to the default file of that class. The list of default names is no longer hardcoded.
- Settings page: one card per named default actually used by the class configs, each listing the records of that class. Vaults whose configs use no named default show no card.
- Existing `defaultCommercial` / `defaultAnimateur` settings are migrated automatically and keep working.

## [1.1.1] - 2026-12-18

### 🌍 Bilingual interface (English / French)
- New 'Interface language' setting: Auto (follows the Obsidian language), English or Français.
- Every user-facing string (commands, settings, modals, notices, menus, AI chat view) goes through a translation module with complete English and French dictionaries.
- Command names cleaned up for the community store: no more duplicated 'CRM: CRM:' prefix, no emojis, base strings in English.

### 🤖 AI prompts in English
- Ollama system prompts and tool descriptions are now written in English and instruct the model to answer in the language of the user's question (works for every language, not just French).

### 🐛 Fixed
- Class commands ('Open/Create: <Class>') could be missing from the command palette when the configured class folder did not exist: the folder path is now normalized (leading './') with a fallback to the default 'config' folder, shared with the vault itself.
- Default paths for fresh installs are now neutral: class config folder 'config', template folder 'Templates' (existing installs keep their configured values).
- Removed a dead code path in class command registration.
- 'Custom name' is now a free text field instead of a hardcoded dropdown.

## [1.1.0] - 2026-12-11

### 🏷️ Renamed to "Markdown CRM"
Display name change only — the plugin id (`obsidian-CRM`) and repository are unchanged, so BRAT installs and settings carry over.

### 💻 Desktop only
`isDesktopOnly: true`: the optional integrations (Thunderbird bridge, local Ollama) rely on Node.js, unavailable on mobile.

### 🌐 Network usage documented
README now documents the three opt-in network features (Ollama at your configured URL, DuckDuckGo queries in the AI chat, local Thunderbird bridge). No telemetry.

### 🛠️ Community store compliance
- No static inline styles: migrated to CSS classes (plugin modals + library display widgets)
- No `innerHTML` with unsanitized content
- Diagnostic `console.log` traces removed (library `console.warn` kept)
- Empty `fundingUrl` removed

## [1.0.13] - 2026-12-11

### 🐛 Fixed

#### Rangement
- **Matérialisation du parent depuis les data** : un enfant dont la propriété parent pointe une fiche inexistante (ex : délégué créé depuis l'onglet Délégués de TE 38, dont la commune n'a pas encore de fiche) restait dans `Personnes/` avec un lien cassé. Le rangement cherche désormais l'entrée dans les data des classes autorisées par la propriété (+sous-classes) et matérialise la fiche parent comme une création normale (parents gérés en récursif), puis range l'enfant dessous
- **`onCreate` tente le rangement** même quand la propriété parent est remplie mais ne résout aucune fiche existante (avant : abandon silencieux)

#### Tables
- **`smartFilter: children` accepte les sous-classes de `source.class`** : une fiche Ecole ou CentreDeLoisirs (`extend: Institution`) apparaît désormais dans la table « Institutions dans la commune » — avant, comparaison exacte du nom de classe

## [1.0.12] - 2026-12-11

### ✨ Added

#### Tables de données (dataTable)
- **`source.conditions`** : filtre les entrées JSON avec le moteur de conditions existant (`equals`, `contains`, groupes...) ; présentes, elles remplacent le filtre par `parent` — ex. lister uniquement les délégués TE 38 d'une institution partenaire
- **Plucking des tableaux** dans les conditions (`postes.institution` teste chaque poste) et mot-clé `current` sur les valeurs `[[lien]]`
- **Colonnes à chemin** : `postes[0].poste` résolu via PropertyNavigator dans les entrées

#### Conditions
- **Indexation de tableau dans les chemins de conditions** (`postes[0].institution`), même syntaxe que les colonnes — permet d'exclure le staff d'une institution des listes de délégués (un délégué a son premier poste ailleurs, sa commune)
- **Conditions d'affichage par onglet** : un onglet d'un bloc `tabs` peut porter ses propres `conditions` ; s'il échoue, il n'est ni affiché ni rendu — un onglet conditionnel (ex. Délégués) rejoint la barre d'onglets principale au lieu d'un second bloc en bas de page

#### Fusion (dataTable)
- **« Fusionner... » ouvre la fiche fusionnée** après le merge (comme « Créer la fiche »)
- **Renommage proposé au Fusionner** (prompt texte) avec feedback par notices

### 🐛 Fixed
- **SelectFromListModal** : Obsidian appelle `close()` avant `onChooseItem` — résolution différée (setTimeout), sinon le picker renvoyait null après sélection
- **Rafraîchissement forcé en deux passes** (2e passe à 2s) : le rendu immédiat pouvait lire un `metadataCache` périmé pendant la tempête renommage/écriture/déplacement de folder-note
- **Fusionner** : cible résolue par nom si le picker ne renvoie pas de fichier ; métadonnées lues avant le renommage ; écriture de guérison différée (1.2s) du cache après déplacement

## [1.0.11] - 2026-12-10

### ✨ Added

#### Tables de données (dataTable)
- **Nouvel item display `dataTable`** : rend, sur une fiche, les entrées JSON de la section `data` d'une classe (pas des fichiers md) dont le champ `parent` est le nom de la fiche courante — ex. les centres de loisirs et écoles d'une commune
- **Rendu visuellement distinct** des tables de fichiers : badge « Données », bordures pointillées, lignes atténuées ; les entrées ayant déjà une fiche sont omises (elles migrent vers les tables de fichiers normales)
- **Bouton « Créer la fiche » par ligne** : matérialise l'entrée en fichier md (process onCreate exécutés, fusion des data de la classe) puis ouvre la fiche créée
- Config : `type: dataTable`, `source.class`, `columns [{name, propertyName}]`

#### Création depuis une donnée (fix lib markdown-crm)
- **`createInstanceFromData` lance désormais les processes `onCreate`** : une commune geo.json née en classe Lieu avec `type: Commune` commute vers Commune (UpdateClassAction) et enchaîne la fusion de ses data — avant, aucun process ne s'exécutait sur ce chemin

### 🐛 Fixed
- **Extension Thunderbird bridge 1.3.3** : signature des identités préservée (`beginNew` sans body + injection), envoi groupé (`to` en tableau), corps markdown rendu proprement (paragraphes, `<br>`, gras/italique)

### ⚡ Performance
- **Cache d'affichage** : version du vault mémorisée par fiche — revenir sur un onglet resté ouvert ne relance plus un `getDisplay` complet si rien n'a changé (tag `data-crm-file` pour ne jamais réutiliser le display d'un autre fichier ouvert dans le même onglet)

## [1.0.10] - 2026-12-09

### ✨ Added

#### Envoi de mail depuis une fiche (Ctrl+M)
- **Pont avec Thunderbird** : le plugin fait tourner un serveur local (127.0.0.1:4590) sondé par l'extension companion « Obsidian CRM Bridge » (xpi fourni à la racine du dépôt) — réponse dans le fil choisi avec `In-Reply-To`/`References` corrects, corps du template injecté au-dessus du texte cité, mise au premier plan de la fenêtre de composition
- **Choix du fil en 2 temps** : le modal propose à quel mail répondre (reçus ET envoyés, via l'historique Thunderbird) ou de créer un nouveau fil ; repli `mailto:` si l'extension est absente
- **Sélection multiple de destinataires** : depuis une Action/Institution, les personnes liées (liens sortants + backlinks) sont proposées dans un fuzzy modal multi-sélection (Ctrl+Space pour cocher, Entrée pour valider) ; envoi groupé en nouveau fil, suivi Email loggé chez chaque destinataire
- **Templates de mail** (classe `TemplateMail`) : objet + corps avec variables substituées (`{nom}`, `{email}`, `{institution}`...), Ctrl+T pour les gérer

#### Barre de recherche uniforme
- **Chips et section `search` de la classe** aussi dans le suggesteur multi-sélection des `MultiFileProperty` — même barre que la recherche de fiches
- **Filtres asynchrones** (`optionalFilter` peut être une Promise)

### 🐛 Fixed
- **MultiSelectFromListModal** : la sélection clavier ne fonctionnait plus dans les versions récentes d'Obsidian — mécaniques éprouvées de `MultiFileSearchModal` (Ctrl+Space sur la suggestion surlignée, re-render propre des cases)

## [1.0.9] - 2026-12-08

### ✨ Added

#### Timeline multi-sources (suivi des contacts)
- **Fusion de plusieurs journaux de suivi dans une même timeline** : journal local de la fiche (éditable, libellé `label`, ex. « Accueil ») + suivis d'ObjectProperty d'autres fiches (sources `class`/`smartFilter`/`conditions`/`property`) avec **write-back** — l'édition écrit chez la fiche source, pas dans la fiche courante
- **Sources de fiches dérivées** (lecture seule, ex. Actions réalisées) : `mapping` (colonne interlocuteur ← propriété commercial de l'action), `defaults` (valeur fixe, ex. type « Action »), `rowClass` (fond ambré), conditions de filtrage — jamais copiées dans la propriété
- **Colonne `_source`** : lien cliquable vers la fiche d'où vient la ligne
- **Bouton + avec menu de cibles** : ajout direct chez une cible ou « Envoi groupé... » (modale à cases à cocher, type/description/date partagés) → une entrée identique avec `groupId` invisible partagé chez chaque contact
- **`groupDisplay: names`** : noms des contacts empilés et cliquables au lieu du badge icône+nombre, **une seule ligne par groupe**
- **`groupOpenTab`** : clic sur un nom → la fiche du contact s'ouvre directement sur son onglet « Suivie » (activation résiliente : l'onglet est ré-affirmé pendant les re-rendus du display)
- **Suppression groupée** : « Supprimer partout (N) » ou « seulement cette ligne »

#### Formules
- **`FormulaProperty` avec `children: true`** : la formule reçoit `enfants` — les valeurs des propriétés de chaque fiche enfant — pour agréger au-delà de la fiche courante (ex. `dernierContact` = date max parmi le suivi de l'institution ET celui de chaque personne liée)

### 🐛 Fixed
- **Titres de propriétés** : le `title` de la config s'affiche dans les fiches même sans `title:` d'item de display
- **Tables** : plus de titre de propriété dans les cellules (l'étiquette empilée au-dessus du widget désalignait verticalement les lignes)
- **Étoiles (RatingProperty)** : couleur du thème `--interactive-accent`, taille 22px, opacité 0.55 — visibles sans être criardes

## [1.0.8] - 2026-12-07

### ✨ Added

#### Blocs `crm-display` (dashboards YAML)
- **N'importe quel fichier .md peut contenir des tableaux et cercles CRM** via un bloc de code ```crm-display```, au même format YAML que `display.items` des configs de classe (`type: table` avec `source.class`/`conditions`/`columns`, `type: circle` avec `groupBy`, `line`/`column`/`tabs` pour la mise en page)
- **Pas de frontmatter ni de propriétés requises** : le bloc fonctionne dans un fichier libre placé n'importe où (ex. `Listes contacts.md`)
- **Rafraîchissement automatique** (débounce 1,5 s) des blocs visibles quand une fiche du vault change
- **Erreurs YAML affichées dans le bloc** au lieu de casser la vue

#### Assistant CRM (IA Ollama)
- **Chat IA latéral** (icône robot, commande "Assistant CRM") avec mode agent : recherche et création de fiches via Ollama en function calling
- **Réponses en markdown avec liens cliquables** vers les fiches, sans citation du chemin de fichier
- **Validation du parent à la création**, recherche web optionnelle, boutons stop et reset du chat

#### Divers
- **"Rafraîchir l'objet" affiche une notice honnête** : rangé (avec la destination), non rangé (parent non résolu) ou succès — au lieu d'un succès silencieux quand rien n'a bougé
- **FileSearchModal : recherche par code postal ou département** pour les lieux issus des data GeoJSON
- **EmailProperty : extraction de l'adresse e-mail d'un collage quelconque** (signature complète, nom + mail...) ; `getCopyValue()` copie l'adresse nue

### 🐛 Fixed

- **SelectProperty : une valeur stockée absente des options** (ex. `Région` avec accent) s'affiche telle quelle en option fantôme (italique/gris) au lieu de retomber silencieusement sur la première option — risque d'écrasement de la vraie valeur éliminé
- **`getFile()` renvoie les dossiers** (contrat IApp) : "Rafraîchir l'objet" range de nouveau les fiches (le déplacement était silencieusement sauté)
- **Suppression des dossiers** : `force: true` (Obsidian refuse `vault.delete(TFolder)` sans force, erreur EISDIR)
- **Sanitisation des retours chariot (`\r`) avant écriture du frontmatter** : les valeurs contenant un CR ne cassent plus le YAML (guillemet coupé en deux lignes, frontmatter illisible)
- **Troncature propre des liens dans les tableaux** (ellipse en fin de nom) et des chips inline MultiFileProperty (au début du nom)
- **FormulaProperty : plus de collision** quand le nom d'une formule est aussi celui d'une propriété existante
- **Agent CRM** : tools au format wrappé OpenAI (function calling réparé avec qwen3), arguments des `tool_calls` en objet, recherche insensible aux accents et tirets, recherche vault obligatoire avant réponse
- **Déplacement parent racine** : fusion quand le dossier destination existe déjà, `onCreate` exécuté seulement à la création (library, bundled)

### ⚡ Performance

- **Latence d'affichage réduite à l'ouverture des fiches** : `findChildren` mémoïsé par read scope, formules marquées `write=false` non persistées, `listFiles` en conversion superficielle (plus de chaîne parents/enfants sur ~2600 fichiers à chaque rendu), diagnostic frontmatter mémoïsé

## [1.0.7] - 2026-12-04

### ✨ Added

#### Navigation & folder notes
- **Clicking a breadcrumb in the file header opens the linked folder note** (e.g. `PACA` opens `PACA.md`) for quick hierarchy navigation; native Obsidian behavior is preserved when no folder note exists. New setting `breadcrumbClickOpensNote` (default: on)

#### TextProperty display
- **Long texts (multi-line JSON, long descriptions) are shown as an excerpt** (first sentence, continuation marked with an ellipsis) instead of flooding the table cell; the full text remains available on hover and when editing
- **The edit textarea is sized to the content** (4 to 15 rows) for comfortable editing of long values

#### RenameFileAction (library `markdown-crm`, bundled)
- **New `normalize` option**: renames files to "Prénom Nom" form (`jean.dupont` → `Jean Dupont`), separators `. _ -` and multiple spaces collapsed to one, accents handled (`émilie` → `Émilie`)
- **New `quickSelect` key for DateProperty**: quick-select buttons under the date field (yesterday/today/tomorrow/next-week) are now independent from `defaultValue`

#### DynamicTable (library, bundled)
- **Optional column `width` in config** (e.g. `width: '30%'`), applied to headers and filter rows

### 🐛 Fixed

#### Creation & rename
- **A created file that gets renamed by an onCreate process now opens correctly**: `createFile` returns the renamed reference, the suggester and open-after-create no longer target a stale path
- **No leading slash for files renamed at vault root**
- **`defaultValue: "today"` resolves to the real date** at file creation instead of the literal string in the frontmatter (file name `today - xxx` → `2026-11-30 - xxx`); explicit dates are no longer overwritten by today's date
- **IdProperty generates its UUID at creation** when a defaultValue is configured

#### Display
- **`suivie` and data tables no longer overflow the pane**: `table-layout: fixed` + `overflow-wrap: anywhere` keep long content inside the cells, delete column pinned to a fixed width
- **Return to display after an edit uses the default layout** instead of forcing `display: block` (Date/Number/File/Media/RangeDate/Time properties)
- **Truncated DynamicTable cells show the full text on hover** (tooltip)

#### Tier 1 fixes from the code review (library, bundled)
- **Invalid input is rejected with a notice** instead of persisting the raw value (Property.updateField; NumberProperty keeps accepting `12,5` pending normalization)
- **SelectProperty no longer writes `options[0]` on rendering** an empty field
- **FileProperty selection cancellation is distinguished** from a selection (ObjectProperty `+` button no longer adds an empty entry)
- **MultiFileProperty/MultiMediaProperty `+` no longer mutates the live array** (deep copy before modification)
- **DynamicTable numeric sort**: numeric values sort numerically, text uses natural (`numeric`) order
- **DynamicMap popup click opens the file** via `app.open`
- **DynamicClassFactory parent link no longer misaligned** when an item fails to load (item/instance pairs)

## [1.0.6] - 2026-10-27

### ✨ Added

#### Search modal (enriched results)
- **`search` section in class config**: `chips` (properties shown as colored pills), `sort`, and `titleTemplate` (clean result titles, e.g. date + lieu instead of the raw file name)
- **Date column pinned at left** of the results, and state shown as a color dot (`display: dot`) instead of text
- **Config sort always active** (even while typing), most recent on top, `Create` pinned first
- **Chip values preloaded from Obsidian's metadata cache**: results render immediately without reading every file
- **Theme-aware chip colors** mapped to Obsidian CSS variables (readable in light and dark themes)

#### Library `markdown-crm` (bundled)
- **Relative date keywords in conditions**: `today`, `yesterday`, `tomorrow`, plus `startOfYear` / `endOfYear` / `startOfMonth` / `endOfMonth` with `+N` / `-N` offsets (e.g. `date >= startOfMonth - 7`)
- **Table columns sorted by option order**: SelectProperty tables now list values in the configuration order, not alphabetically
- **Computed properties re-render targeted**: refreshing only the widgets whose sources changed, and a one-shot delayed display rebuild after the initial render
- **UI refresh before slow processes**: `onPropertyChanged` fires before `onPropertyChange` processes (renames, folder moves), so the display updates immediately

### 🐛 Fixed

#### Infinite update loop (critical)
- **Editing an animation date no longer starts an endless write/render cycle**: updates with unchanged values are skipped at every level (widget `updateObject`, `Classe.updatePropertyValue`), and add/remove operations no longer mutate the live metadata cache in place
- **Cache poisoning on edit**: `ObjectProperty.updateObject` works on a deep copy, so the metadata cache is never mutated by a widget
- **Vault cache out of sync on rename**: the class cache entry follows the file when a process renames it
- **flatpickr `onClose` no longer wipes the selected date** (the "date pas mise à jour" erratic behavior)
- **Read-only date properties can no longer be edited by clicking** them
- **Table totals parse formatted values** from file data ("1 000 €", French/US number formats)
- **Waits for Obsidian's `metadataCache` `changed` event after frontmatter writes** (no more stale reads on quick successive edits)
- **State dots visible in all themes** (previously invisible except black)

## [1.0.5] - 2026-10-19

### ✨ Added

#### Number display
- **New visual variants** (`display:` option): `plain` (big bold number, no circle - e.g. totals), `bar` (horizontal progress bar) and `ring` (default, unchanged)
- **prefix / suffix** options around the number (e.g. `prefix: "≈ "`, `suffix: " HT"`)
- **Thousands separator** on number displays, defaulting to a space (`1 234 567`); set `thousandsSeparator: ""` to disable
- **Automatic "% unit"** for the percent formula when no unit is configured

#### Library `markdown-crm` (bundled)
- **Date conditions on dateRange properties**: comparisons (greaterThan, lessThan, ...) now resolve RangeDateProperty values by the start of the range instead of comparing only the year
- **Relative date keywords**: `today`, `yesterday`, `tomorrow` accepted as condition values (e.g. `date >= today` for "Prochaines actions")
- **`groups` object form normalized**: the YAML shorthand `groups:\n  conditions:` (without the list dash) now applies the filter instead of being silently ignored
- **NumberDisplay calculations fall back to property.read()**: sum/avg/count on FormulaProperty (e.g. Action.montant) now compute the formula instead of returning 0
- **NumberDisplay ring fill fixed**: percent values keep percentage mode (max 100) and other formulas use the resolved max, instead of always falling back to value/100
- **Collect mode for countDistinct**: paths like `financeurs.financeur.parent,clients.client.parent` now gather ALL values (flattened arrays, `parent` keyword after links) instead of discarding multi-element arrays
- **`parent` keyword after links**: `financeurs.financeur.parent` now resolves the parent of the linked institution (previously undefined)
- **updateParentFolder verifies placement when parent value is unchanged**: misplaced files are re-sorted (lightweight check, no vault scan when already in place)
- **Classe.update() re-sorts the file**: the "Rafraichir l'objet" context menu now fixes files in the wrong folder
- **MultiFileProperty empty selection logging** and robust error handling in selectMultipleFile

## [1.0.4] - 2026-10-19

### 🐛 Fixed

#### Multi-File Selection (fuzzy search)
- **Enter now selects directly**: pressing Enter on the active suggestion adds the item and validates immediately (no more Ctrl+Space then Enter required)
- **Root cause fixed**: Obsidian calls `close()` BEFORE `onChooseItem`, so the final selection was built too early (always empty) and `onChooseMulti` was never called — the selection is now built inside the timeout, after Obsidian has registered the chosen item
- **Robust error handling in `selectMultipleFile`**: `getFromFile` failures are now caught and logged instead of leaving the promise unresolved forever (the add button silently did nothing)
- **Notice on load errors**: when a selected file cannot be resolved to a class, the user sees the error and the file is skipped instead of blocking the whole selection
- **Fixed keydown listener leak**: `removeEventListener` never matched the handler because `bind()` created a new function on each call; the handler is now bound once in the constructor
- **Ctrl+Space multi-select kept**: toggle multiple files without closing, then confirm with Enter or Escape

#### Library `markdown-crm` (bundled)
- **Nested ObjectProperty reload fixed**: `ObjectProperty` and `MultiFileProperty` now store their container reference (`containerElement`) for reliable reload in nested structures (e.g. actions → financeurs → contacts)
- **Empty selection logging**: `MultiFileProperty.addProperty` logs a warning and returns early when no file resolves, instead of failing silently

## [1.0.0] - 2026-01-01

### 🎉 First Major Release

Major stable release with enhanced functionality, improved performance, and new features.

### ✨ Added

#### Core Features
- **Enhanced File/Folder Management**: Complete support for folder operations including move, delete, and rename
- **Folder Notes System**: Automatic folder note creation and management with configurable positioning (inside/outside)
- **Smart Folder-File Synchronization**: Automatic folder renaming when associated folder notes are renamed
- **Advanced URL Fragment Handling**: Support for opening files with URL fragments (#animations[0])
- **Comprehensive Property Configuration**: Full tooltip and title support for all property types

#### Interface Improvements
- **Enhanced CSS Styling**: Improved property alignment with icon positioning on same line as content
- **Refresh Functionality**: Settings panel refresh button for vault synchronization
- **Better Visual Feedback**: Enhanced folder styles with underline indicators for folder notes
- **Improved Error Handling**: Better error messages and logging throughout the system

#### Data Management
- **Geographic Data Integration**: Complete French geographic data with proper encoding (regions, departments, communes)
- **Region Code Standardization**: Official region abbreviations (AURA, HDF, PACA, etc.) with proper encoding
- **UTF-8 Encoding Fixes**: Resolved all character encoding issues in geographic data

#### Developer Experience
- **Enhanced TypeScript Support**: Improved type definitions and better IDE support
- **Separated Concerns**: Split file and folder operations into dedicated methods (getFile/getFolder)
- **Better Debugging**: Enhanced logging and error tracking for troubleshooting

### 🔄 Changed
- **Improved Move Operations**: Enhanced folder moving with better validation and logging
- **Optimized Performance**: Better handling of large folder structures and file operations
- **Refined UI Components**: More consistent and accessible user interface elements

### 🐛 Fixed
- **Encoding Issues**: Resolved UTF-8 character display problems in French geographic data
- **Folder Operations**: Fixed folder moving and renaming with non-empty directories
- **Link Updates**: Preserved Obsidian's automatic link correction during file operations
- **Memory Leaks**: Better cleanup of event listeners and observers

### 📚 Documentation
- **Updated Configuration Examples**: Better examples for property configurations
- **Enhanced README**: More comprehensive setup and usage instructions

## [0.1.0] - 2025-11-16

### 🎉 Initial Beta Release

First public beta release of Obsidian CRM with core functionality.

### ✨ Added

#### Core Features
- **Dynamic Class System**: YAML-based class configuration with full customization
- **Rich Property Types**: Support for 15+ property types (Email, Phone, File, MultiFile, Select, Rating, Date, etc.)
- **External Data Integration**: Load and create files automatically from JSON data sources
- **Intelligent Search Modal**: `FileSearchModal` with smart search across multiple fields
- **Recursive Creation**: Automatic creation of parent hierarchy and folder structure
- **Folder Management**: `FileFolderManager` with 321 folder notes support
  - Underline folders containing files
  - Hide folder notes
  - Click-to-open functionality

#### Data Management
- **Geographic Data Support**: 36,360 French administrative divisions (regions, departments, communes)
- **Dynamic Data Reloading**: Automatic refresh when data files change
- **Parent Resolution**: Intelligent parent linking and hierarchy creation
- **Multi-field Search**: Search by name, title, postal code, and name parts

#### UI/UX
- **Custom Display Containers**: Line, column, tabs, and fold layouts
- **Modal System**: Improved modals for file search and creation
- **Visual Feedback**: Icons, colors, and hover states
- **Rating Property**: Star rating system with proper SVG styling

#### Developer Experience
- **395 Automated Tests**: 100% passing test suite
- **Code Coverage**: >95% code coverage
- **TypeScript**: Full TypeScript implementation
- **Modular Architecture**: Clean separation of concerns
- **Comprehensive Documentation**: README, Wiki, and inline comments

### 🏗️ Architecture

#### New Components
- `FileSearchModal`: Smart file search with data integration
- `ClassFileModals`: Helper class for class file operations (220 lines)
- `FileFolderManager`: Centralized folder note management
- `ConfigLoader`: YAML configuration loading with data support
- `ClassConfigManager`: Dynamic class creation and management
- `DynamicClassFactory`: Instance creation from data with parent resolution

#### Refactoring
- **main.ts**: Reduced from 740 to 551 lines (-26%)
- Moved folder note logic to `FileFolderManager`
- Moved class file modals to `ClassFileModals`
- Improved code organization and maintainability

### 🐛 Fixed
- Star rating icons now display correctly (fill + stroke CSS)
- Metadata update timing issues resolved
- File creation from geo.json data working properly
- Search now finds items by title, postal code, and name parts
- Folder creation before file creation prevents ENOENT errors

### 🔧 Technical Details

#### Configuration
- **configPath**: `Outils/Obsidian/Config`
- **dataPath**: `Outils/Obsidian/Data`
- **Automatic path resolution**: Config/Data folder structure

#### Data Format
```json
{
  "nom": "59000 - Lille",
  "title": "Lille",
  "type": "Commune",
  "parent": "Métropole Européenne de Lille",
  "code_postal": "59000",
  "code_insee": "59350"
}
```

#### Search Logic
- Search in `title` field (e.g., "Lille")
- Search in `code_postal` field (e.g., "59000")
- Search in `nom` field (e.g., "59000 - Lille")
- Search in name parts after " - " (e.g., "Lille" from "59000 - Lille")

### 📦 Dependencies
- `obsidian`: ^1.7.2
- `markdown-crm`: ^1.0.0 (commit 5b82607)
- `js-yaml`: ^4.1.0
- Full TypeScript support

### 🧪 Testing
- **Test Suites**: 395 tests passing
- **Coverage**: >95% code coverage
- **Test Types**:
  - Unit tests for all components
  - Integration tests for workflows
  - Configuration validation tests
  - DOM/UI interaction tests
  - Regression tests

### 📝 Documentation
- Comprehensive README with examples
- Wiki documentation structure
- Inline code comments
- Type definitions for all APIs
- Migration guides

### ⚠️ Known Issues
- None reported in this release

### 🔮 Coming Next (v0.2)
- Improved error handling
- UI configuration interface
- Additional property types
- Performance optimizations
- More data source formats

---

**Full Changelog**: https://github.com/lasagne20/obsidian-CRM/commits/v0.1.0
