# Rally — Changelog

## Unreleased

- Renamed the module from Mob Tokens to Rally. The module ID is now `rally`.
- Existing Mob Tokens groups and settings are copied to Rally once per world, after Mob Tokens is disabled.
- Fixed morale checks on OSRIC/ARS. Percentile scores were rolled on 2d6 and always passed, and blank scores almost always failed. Scores now roll the matching dice, and a blank score uses 50% + 5% per Hit Die.
- Removed unused duplicate entry scripts.
- Party groups now save each member's token. Splitting restores its HP, effects, items, name and initiative.
- Party groups show each member's own HP, and the same monster can be added more than once.
- Tokens placed by grouping or splitting share the group token's elevation and scene level.
- New mobs default to the selected tokens' average HP, or to the average of the actor's HP formula, instead of 1 HP each.
- Unnamed mobs get a letter, such as "Ogre A x5", in the sidebar and on the count badge.
- Creatures split off on their own become ordinary tokens of their monster instead of new actors, on the mob's initiative if there is a fight.
- New groups go in a "Rally Groups" folder by default. Mobs that are fully split or regrouped are removed from the sidebar.
- Added **Clean Up Unused Groups** to the right-click menu of group actors and the group folder.
- Morale and Armor Class set on a mob carry over when it splits.
- Tokens placed by grouping or splitting avoid squares that already hold a token.
- Mobs remember each creature's HP. Selected tokens keep their own HP, extra creatures are rolled in systems that roll monster HP (ARS, and D&D 5e when that setting is on), casualties follow the real values, and splitting gives each creature back its own HP. Enter a number to give every creature the same HP.
- Fixed new mobs starting with too little HP, or none, when the creature count was higher than the number of selected tokens. Mobs now start at full HP, less any damage the selected tokens had.
- Fixed regrouping a mob with casualties suggesting too much HP per creature.
- Fixed mob morale being rolled once per connected user. Only the active GM's client now updates mobs.
- A creature split off on its own goes back to its normal sheet, with no group panel, count badge or mob morale. It is named like "Ogre #1" and can be grouped again.
- Reorganized the mob create and split dialogs. The example counts now match the number of creatures.
- Mobs keep the name you give them, both when creating them and when renaming them later.
- Made the count badge on group tokens about twice as large and sharper when zoomed in.
- Token buttons are now labelled and coloured: red for mobs, blue for parties.

## 0.7.4

- Removed language-file dependency by inlining module UI copy into code and templates.
- Removed `languages` manifest registration and deleted `lang/en.json`.
- Updated release packaging validation to match manifest-referenced assets and prevent install-time missing-file failures.

## 0.7.3

- Added mob-group panel drag-and-drop add flow (source actor and same-source mob groups) for parity with party add behavior.
- Added mob-group "Remove Creatures" control and validation to keep add/remove management balanced in-sheet.
- Improved mob panel affordance and usability with a larger drop zone and clearer dual action button styling.

## 0.7.2

- Refactored group UI logic into focused modules for dialogs, HUD actions, panel behavior, and actor create/split operations.
- Split UI Playwright coverage into focused spec files with shared test helpers for maintainability.
- Stabilized and restored the fourth gate test for create/split workflow while preserving coverage intent.

## 0.7.1

- Fixed Playwright gate test scripts to target literal `[gate]` tags.
- Relaxed Foundry test login readiness checks to avoid false startup timeouts in slower environments.
- Stabilized minimal gate coverage for core create/split and party member add/remove flows.

## 0.7.0

- Added Actor Directory folder context action to create Party Groups from folder members with automatic preselection.
- Added Player Character and Non-player Character filters to the Party Group actor picker.
- Added click-to-place Party Proxy token flow (including ghost preview) when creating from directory/folder without a reference token.
- Improved Party Proxy split placement and teardown behavior to reduce system-specific console noise and missing-id delete races.
- Updated Foundry API usage for namespaced `Ray` and `loadTexture` access.
- Migrated dialog usage to DialogV2-only paths to avoid legacy V1 framework warnings.
- Added dedicated Party Proxy sheet layout with member add/remove management and drag-and-drop member add zones.
- Added Party Proxy member HP bars for improved at-a-glance health tracking.
- Improved party panel event handling to prevent actor sheet openings from party member list interactions.
- Updated TextEditor drag-data usage to namespaced `foundry.applications.ux.TextEditor.implementation`.

## 0.6.0

- Added system adapter scaffolding (`generic`, `dnd5e`, `osric`) to centralize system-specific behavior.
- Added optional Morale and Armor Class fields to group creation dialogs when those fields are available on the source actor.
- Added adapter-driven stat path resolution for creation-time Morale/AC overrides.
- Added movement-only Party Proxy grouping mode with dedicated HUD create/split controls and member restore behavior.
- Added Actor Directory shortcut to create Party Proxy groups from a searchable world-actor picker.

## 0.5.0

- Added group sheet Current HP editing for GMs, including signed relative input (`+N`/`-N`) and Enter/blur autosave.
- Added focus-select behavior for sheet Current HP input for faster in-play adjustments.
- Added system-aware morale default initialization so new dnd5e worlds start with morale checks disabled.
- Updated morale panel visibility to follow the morale setting so toggling the setting controls both checks and UI visibility.

## 0.4.0

- Added create-from-selection multi-group support so one action can create multiple group actors from selected tokens using explicit counts (example: `10, 10, 3`).
- Added one-click split option to break a group into individual actors (`1,1,1...`) directly from the split dialog.
- Added split token placement support so newly created split groups can be placed adjacent to the original token.
- Added actor-folder selection in create dialogs so new groups are created in the chosen Actor Directory folder.
- Added localization updates for folder selection, create-time split hints, and split-to-individuals dialog labels.

## 0.3.0

- Added split-group workflow with explicit subgroup sizes and HP-preserving distribution.
- Added token HUD actions for map-first workflows (create from selected tokens and split from grouped token).
- Added editable group naming in create flows.
- Added optional replacement of selected source tokens with newly created grouped token(s).
- Added Playwright UI regression scaffold with Foundry login helpers and create/split flow coverage.

## 0.2.0

- Added initial Foundry VTT v14 module scaffold.
- Added Actor Directory context action to create grouped actors.
- Added pooled HP tracking and automatic remaining-member recalculation.
- Added actor and token name syncing for surviving member counts.
- Added basic combat defeat syncing for groups reduced to 0 HP.
- Added actor sheet group information panel.
- Added modular refactor for hooks, UI, sync logic, morale logic, badge rendering, and shared helpers/constants.
- Added compact token count badge with scaling updates.
- Added morale checks, chat reporting, and sheet-panel morale status/reset workflow.
- Added README and backlog documentation.
