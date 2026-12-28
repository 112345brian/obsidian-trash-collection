# Obsidian Trash Collection

A triage plugin for Obsidian that surfaces notes that have gone stale — orphans, unfiled drafts, or anything matching your own frontmatter rules — and lets you delete or link them in a single pass.

## What it does

Trash Collection periodically scans your vault for notes that meet configurable conditions (nothing links to them, a property is empty or still holds a placeholder, etc.) and shows them to you for review. You swipe or click to trash each one or keep it; a kept note is not offered again for a while, and can optionally be linked to another note.

## Installation

Manual install: build (`npm run build`) or download a release, copy `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/trash-collection/`, and enable the plugin. Requires Obsidian 1.13.0 or later.

## Usage

### Opening the review

- **Ribbon icon** (trash can) — opens the review modal
- **Command palette** → "Trash collection: Review stale notes"
- **Startup notification** — optional notice on launch when candidates exist; select it to start the review

### Code block widget

Embed a live candidate list in any note: A note that holds the widget is never listed.

````
```trash-collection
```
````

The widget lists all current candidates with buttons to delete or link each note. It updates when settings or notes change. The trash button asks first and keeps attachments; swiping in the review modal does not ask, unless Obsidian's **Deleted files** setting is **Permanently delete**, where every deletion asks and cannot be undone.

Override the max items per block:

````
```trash-collection
maxItems: 5
```
````

### Review modal (Pass 1)

Each card shows the note name, age, why the note is offered, its properties and a body preview. Swipe left / press **←** to trash, swipe right / press **→** to keep. **Back** (or **Cmd/Ctrl+Z**) returns to the last kept note; a trashed note is restored from the trash, not from the review. Select the title to read the whole note, or use **Open note** to close the review and open it. A swipe must be clearly sideways, and one that starts on a link, table or code block does nothing. A note that stops matching while the review is open is kept.

A kept note is not offered again for 30 days (configurable; 0 offers it every time).

Nothing is listed while Obsidian is still indexing links. This relies on internal parts of Obsidian; if a future version changes them, the plugin lists nothing and says so.

### Linking kept notes (Pass 2)

When **Link kept notes** is on (off by default), kept notes proceed to a second pass where you type a note name and the plugin either:

- **Replaces a link** in the note body — swaps a placeholder wikilink (e.g. `[[Inbox]]`) with the note you choose
- **Sets a property** — writes the chosen note as the value of a property (e.g. `parent`). A list keeps its values and gains the new one; only placeholders are replaced (the **Link to replace** value, or a wikilink used in a `contains`/`equals` condition on that key)

Type a shortcut (configured in settings) to pick a frequently used note without typing its full name.

## Configuration

### What to review

| Setting | Description |
|---|---|
| Notes nothing links to | Offer notes that no other note links to |
| Only if they also link to nothing | Leave out notes that link to another note (links named in property rules don't count). On by default. |
| Minimum age / Age unit | Only offer notes older than this (minutes / hours / days) |
| Measure age from | Date created, date last changed, or a date property |

### Review

| Setting | Description |
|---|---|
| Link kept notes | After the review, link each kept note to another note. Off by default. |
| How to link | **Replace a link in the note** or **Set a property** |
| Link to replace | The link swapped for the chosen note. Required when replacing a link. |
| Property to set | Required when setting a property |
| Shortcuts | Short names for notes you link to often, e.g. `ref` for `Reference`. Case is ignored. |
| Days before a kept note returns | Default 30. 0 = offer it again next time. |
| Kept notes being skipped | How many there are, and a button to clear the list |

### Notifications

A notice when Obsidian starts and there are notes to review, at most once every chosen number of days (0 = every start).

### List inside a note

**Notes shown in the list** — how many notes a `trash-collection` code block shows. 0 = show all. Override per block with `maxItems: N` in the block body.

### Property rules

Also offer notes based on their properties (frontmatter). Conditions are organized into **groups**. In each group either **All must match** or **Any can match**, and the groups are then combined by **Combine groups**: **Any** offers a note that matches one group, or that nothing links to; **All** requires every group, and no links if that option is on.

Each condition has three parts. Select one to edit it.

- **Property** — the property to check (e.g. `status`), or empty to check all of them
- **Condition** — `contains`, `doesn't contain`, `equals`, `doesn't equal`, `is filled in`, `is empty`
- **Value** — the text to match (e.g. `[[Inbox]]`, `draft`, `true`). Not used for `is filled in` / `is empty`.

**Example** — offer a note that has no category *or* still holds a placeholder link. Set **Combine groups** to **Any** and add two groups:

- **Group 1, all must match:** `type is empty` · `topic is empty`
- **Group 2, any can match:** `type contains [[Inbox]]` · `topic contains [[Inbox]]`

With **Only if they also link to nothing** on, `contains` values written as `[[wikilinks]]` are treated as placeholders: links to them don't count as real connections. Property names match regardless of case. A condition with a blank value never matches.

With a date property, dates can be `YYYY-MM-DD` (or with `/` or `.`), `12/20/2026` (month first), `December 20, 2026`, `20 Dec 2026`, optionally with a time, `YYYYMMDD`, `YYYYMMDDHHmm`, `YYYYMMDDHHmmss` or milliseconds since 1970. Without a time zone they are local time. Anything else falls back to the file's creation date.

### Exclusions

| Setting | Description |
|---|---|
| Skipped folders | Skip all notes under these folder paths |
| Skipped notes | Skip specific notes by path |
| Skip when a property is true | Skip notes where any of these properties (in any case) is `true` or `yes`, or a list containing one |
| Skip when a property contains | Skip notes where any property value, however deeply nested, contains this text |

Excluded notes and folders follow renames and moves made while the plugin is running.

## Public API

Other plugins can read the current candidate list without opening the review. The plugin is not an npm package; reach it through the app:

```ts
const api = (app as any).plugins?.plugins?.["trash-collection"]?.api;
// Empty while Obsidian is indexing or the settings file is unreadable.
if (api?.version === 1) {
  const candidates: TFile[] = api.getCandidates();
  await api.openTriage();
}
```

## Layout

| Path | What goes there |
|---|---|
| `src/plugin.ts` | The plugin class and esbuild entry point |
| `src/api.ts` | The public API for other plugins |
| `src/settings/` | The settings model: defaults, migration of stored data, exclusions, kept-note snoozing |
| `src/detection/` | Deciding what to offer: candidates, property conditions, dates, notes holding the code block, indexing state |
| `src/actions/` | Changing the vault: trashing, linking kept notes, frontmatter edits |
| `src/ui/` | Modals, the code block, the settings tab, input suggestions and swipe gestures |
| `test/` | Fakes shared between tests |
| `scripts/` | Test runner and release scripts |

A module's tests sit beside it as `module.test.ts`. `src/release.test.ts` is the exception: it tests the release scripts and files.

## Releasing

User-visible changes include a [Changeset](.changeset/README.md), which also describes the release steps. In short: `npm run version-packages`, commit, then tag the commit with the bare version (`1.2.3`, no `v` prefix).

## License

GPL-3.0. See [LICENSE](LICENSE).
