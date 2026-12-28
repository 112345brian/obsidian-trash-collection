# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Obsidian users broadly, including ones with no particular note system. Someone who has just installed it should understand it from the UI alone, without the README.

They review on phone and desktop about equally, so touch and keyboard both count.

## Product Purpose

Finds notes that have gone stale (no links, unfiled drafts, or matching the user's frontmatter rules) and gets the user through them in one pass: trash or keep, then optionally link each kept note to a parent. Success is a cleared list with little effort and nothing lost that the user wanted.

## Positioning

The user's own rules (orphan check plus grouped frontmatter conditions) decide what is offered, and review and filing happen in the same flow.

## Operating Context

- Entry points: ribbon icon, command palette, a startup notice, and a `trash-collection` code block placed in any note.
- Deletion follows the vault's deleted-files setting, which may be the system trash, the vault `.trash` folder, or permanent deletion.
- Vaults may be synced, so settings and links can arrive late or half-written.

## Capabilities and Constraints

- Obsidian plugin, desktop and mobile (`isDesktopOnly: false`), minimum app version 1.13.0.
- UI uses Obsidian's native components and theme variables, so it follows the user's theme.
- Nothing is offered until links are resolved and settings are readable; otherwise linked or excluded notes could look trashable.

## Product Principles

1. Speed first: the fewest taps to clear the list. Recoverable trashing relies on the trash for recovery and does not ask.
2. Never lose data silently: anything that cannot be undone asks first, and accidental gestures (such as scrolling) do not act.
3. When unsure whether a note is safe to offer, do not offer it.
4. Self-explanatory to a stranger: no terms that assume the author's note system.
5. Feel like part of Obsidian, on a phone as much as on a desktop.

## Accessibility & Inclusion

No formal standard established. Every action must work by both touch and keyboard.
