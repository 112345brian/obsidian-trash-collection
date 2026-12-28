---
"obsidian-trash-collection": patch
---

Fewer notes are wrongly offered for trashing: only wikilink `contains` values count as placeholders; numeric and compact frontmatter dates (such as `20261227`) are read correctly, and unreadable ones use the file's creation date; exclusions and conditions match property names in any case, exclusion keys accept `yes`, `True` and `[true]`, and excluded values are found inside nested properties; and settings of the wrong type in `data.json` no longer pass every note.
