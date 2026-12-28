# Obsidian Trash Collection

A triage plugin for Obsidian that surfaces notes that have gone stale — orphans, uncategorized drafts, or anything matching your own frontmatter rules — and lets you delete or categorize them in a single pass.

## What it does

Trash Collection periodically scans your vault for notes that meet configurable conditions (no incoming links, a placeholder `up` value, a flagged frontmatter key, etc.) and shows them to you for review. You swipe or click to trash each one or keep it; kept notes can optionally go through a second pass where you link them to a parent note.

## Installation

Manual install: build (`npm run build`) or download a release, copy `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/trash-collection/`, and enable the plugin. Requires Obsidian 1.13.0 or later.

## Usage

### Opening the triage modal

- **Ribbon icon** (trash can) — opens the review modal
- **Command palette** → "Trash collection: Review orphan notes"
- **Startup notification** — optional notice on launch when candidates exist; click it to open triage

### Code block widget

Embed a live candidate list in any note: A note that holds the widget is never listed.

````
```trash-collection
```
````

The widget lists all current candidates with Delete and Categorize buttons. It updates when settings or notes change. The trash button asks first and keeps attachments; swiping in the review modal does not ask, unless Obsidian's **Deleted files** setting is **Permanently delete**, where every deletion asks and cannot be undone.

Override the max items per block:

````
```trash-collection
maxItems: 5
```
````

### Review modal (Pass 1)

Each card shows the note name, age, frontmatter properties, and a body preview. Swipe left / press **←** to trash, swipe right / press **→** to keep. Click the title to open the note without closing the modal. A swipe must be clearly sideways, and one that starts on a link, table or code block does nothing. A note that stops matching while the review is open is kept.

Nothing is listed while Obsidian is still indexing links. This relies on internal parts of Obsidian; if a future version changes them, the plugin lists nothing and says so.

### Categorize (Pass 2)

When **Two-pass review** is enabled, kept notes proceed to a second pass where you type a note name and the plugin either:

- **Replaces a link** in the note body — swaps a placeholder wikilink (e.g. `[[Unique Notes]]`) with the note you choose
- **Sets a frontmatter key** — writes the chosen note as the value of a key (e.g. `up`). A list keeps its values and gains the new one; only placeholders are replaced (the **Link to replace** value, or a wikilink used in a `contains`/`equals` condition on that key)

Type a shortcut alias (configured in settings) to quickly resolve common parent notes without typing the full name.

## Configuration

### Detection

| Setting | Description |
|---|---|
| Age field | Which date to use: file created, file modified, or a frontmatter key |
| Age threshold | Only flag notes older than this (minutes / hours / days) |
| Combine groups | **Any (OR)** — flag if any group (or the orphan check) matches. **All (AND)** — require every group and the orphan check. |
| Orphan check | Flag notes with no incoming wikilinks |
| Strict orphan | Require no outgoing links either (ignoring placeholder link targets). On by default. |
| Frontmatter conditions | One or more **condition groups** (see below) |

#### Frontmatter conditions

Conditions are organized into **groups**. Each group has its own match mode — **Match any (OR)** or **Match all (AND)** — and the groups are then combined by the top-level **Combine groups** setting. This two-level structure lets you mix OR and AND in a single rule.

Each condition inside a group has three parts:

- **Field** — a frontmatter key to check (e.g. `up`, `status`) or `any` to check all fields
- **Operator** — `contains`, `doesn't contain`, `equals`, `doesn't equal`, `is filled in`, `is empty`
- **Value** — the string to match (e.g. `[[Unique Notes]]`, `draft`, `true`). Ignored for `is filled in` / `is empty`, which only test whether the field has a value.

**Example** — treat a note as trash if it's uncategorized *or* still holds a placeholder link. Set **Combine groups: Any (OR)** and add two groups:

- **Group 1 — Match all (AND):** `instance-of is empty` · `part-of is empty`
- **Group 2 — Match any (OR):** `instance-of contains [[Unique Notes]]` · `part-of contains [[Unique Notes]]`

A note is flagged when *both* `instance-of` and `part-of` are empty, **or** when *either* one still points at `[[Unique Notes]]`.

In strict orphan mode, `contains` values written as `[[wikilinks]]` are treated as placeholders: links to them don't count as real connections. Property names match regardless of case. A condition with a blank value never matches.

With the frontmatter age field, dates can be `YYYY-MM-DD` (or with `/` or `.`), `12/20/2026` (month first), `December 20, 2026`, `20 Dec 2026`, optionally with a time, `YYYYMMDD`, `YYYYMMDDHHmm`, `YYYYMMDDHHmmss` or milliseconds since 1970. Without a time zone they are local time. Anything else falls back to the file's creation date.

### Exclusions

| Setting | Description |
|---|---|
| Exclude folders | Skip all notes under these folder paths |
| Exclude notes | Skip specific notes by path |
| Exclude by frontmatter key | Skip notes where any of these keys (in any case) is `true` or `yes`, or a list containing one |
| Exclude by frontmatter value | Skip notes where any frontmatter value, however deeply nested, contains these strings |

Excluded notes and folders follow renames and moves made while the plugin is running.

### Widget

**Max items shown** — how many notes the code block widget shows globally. 0 = show all. Override per block with `maxItems: N` in the block body.

### Review mode

**Two-pass review** — enable to add the categorize step after triage. Disable for delete-only review.

**Action** (when two-pass is on):
- **Replace a link in the note body** — specify the placeholder wikilink to swap out
- **Set a frontmatter key** — specify the key to write the chosen note into

**Shortcuts** — short aliases for common parent note names used in pass 2. For example, alias `ref` → `Reference` so typing `ref` in the pass 2 input resolves to `[[Reference]]`.

## Public API

Other plugins can read the current candidate list without opening the triage modal. The plugin is not an npm package; reach it through the app:

```ts
const api = (app as any).plugins?.plugins?.["trash-collection"]?.api;
// Empty while Obsidian is indexing or the settings file is unreadable.
if (api?.version === 1) {
  const candidates: TFile[] = api.getCandidates();
  await api.openTriage();
}
```

## Releasing

User-visible changes include a [Changeset](.changeset/README.md), which also describes the release steps. In short: `npm run version-packages`, commit, then tag the commit with the bare version (`1.2.3`, no `v` prefix).

## License

GPL-3.0. See [LICENSE](LICENSE).
