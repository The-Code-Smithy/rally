# Mob Tokens — Backlog

## Ready To Ship (v0.7.4)

- Enemy grouping workflow is stable: create/split flows, pooled HP handling, and group sheet interactions are in place.
- Movement-only Party Proxy grouping is stable: create from selected tokens, create from Actor Directory picker/folder, and split back to members.
- Party Proxy sheet UX is complete for current scope: member add/remove, drag/drop member add, and HP bar visibility.
- Group UI codebase has been split into focused modules for dialogs, HUD actions, panel behavior, and actor operations.
- UI Playwright tests were split into focused specs with shared helpers, and gate coverage now validates four critical flows.
- Localization dependency removed from runtime and templates; UI copy is now bundled directly in module code.
- Release packaging now validates manifest-referenced assets without requiring `lang/en.json`.
- Release baseline validated: gate suite passing on `0.7.4`.

## Near Term

- Extend actor sheet controls beyond Current HP (for example original count and HP per creature) with safe pooled-HP recalculation.
- Add a module setting for count badge location (upper-left, upper-right, or hidden).
- Expand system adapters with explicit HP/AC/morale path coverage and compatibility checks for supported systems.
- Add a confirmation flow for creating multiple groups from the same source actor.

## Future Features

- Merge compatible groups.
- Support mixed-creature or leader-plus-followers group compositions.
- Add optional attack scaling and swarm-style damage rules.
- Add encounter-side utilities for converting many placed tokens into grouped actors.
- Add tests or reproducible validation fixtures for supported systems.
