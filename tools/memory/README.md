# Memory

Atlas's long-term memory: curated facts about the user and their world, kept across conversations, restarts and model changes. Built in, and the reference implementation for a tool that owns data.

## Actions

| Action | Access      | What it does                                                                                                |
| ------ | ----------- | ----------------------------------------------------------------------------------------------------------- |
| Search | read        | Keyword search over titles, tags and text; best matches first, with excerpts.                               |
| View   | read        | One memory in full by id; a category's memories; or an overview of all categories.                          |
| Save   | write       | A new memory, with title, content, category, tags and optional source message ids. Flags likely duplicates. |
| Update | write       | Changes fields of a memory: replace or append to its text, rename it, recategorize, retag.                  |
| Delete | destructive | Removes a memory, for example when the user asks Atlas to forget something.                                 |

Categories: `profile`, `preferences`, `people`, `projects`, `decisions`, `routines`, `goals`, `instructions`, `notes`.

## Core memories

A core memory is one Atlas always knows: it is part of every turn's instructions instead of being looked up. Atlas marks a memory as core, or stops doing so, with `core` on Save and Update. There are at most 20, and each adds up to 600 characters, so they are for what matters in almost any conversation: a name, an allergy, how the user wants to be answered.

After the update that brought core memories, Atlas goes through what it already knew once, in the background, and marks what belongs there.

When Atlas should save, search, update and forget is in the system prompt (`apps/server/src/atlas/systemPrompt.ts`). In short: save durable things selectively, search before answering and before saving, update instead of duplicating, delete on request, and never store secrets.

## Each turn

Core memories come with every turn. Besides them, Memory adds a short note in front of the model: how many memories exist and up to three others that match the user's new message by keyword. It costs no model call and never dumps the whole memory. The model searches or views when it needs more.

## Storage

Memories are Markdown files in Atlas's data folder, one per memory, in a folder per category:

```
<atlas data>/tools/memory/
  preferences/favourite-coffee--m-3f9a1c2b7d4e5f60.md
  people/sam-rivera--m-91ab02cd34ef5678.md
```

```markdown
---
id: "m-3f9a1c2b7d4e5f60"
title: "Favourite coffee"
category: "preferences"
tags: ["coffee"]
created: "2026-12-20T09:14:03.000Z"
updated: "2026-12-20T09:14:03.000Z"
sourceMessageIds: ["message-1"]
---

Oat flat white, no sugar.
```

- A core memory has one more line, `core: true`.
- Ids are stable: renaming or recategorizing a memory moves its file but keeps its id.
- Writes are atomic (temporary file, then rename) and one at a time.
- You can read and edit the files by hand. Memory notices changes on its next call. Keep the `--<id>.md` suffix in the file name.
- Deleting a memory removes its file. The conversation history keeps the messages it came from.
- Memory cannot read or write anything outside its folder. At most 5,000 memories of up to 8,000 characters each.

Back up `<atlas data>/tools/memory/` to keep Atlas's memory.

## Configuration

None. Disable it with `"disabledTools": ["memory"]` in `<atlas data>/config.json`, and limit how much it adds to each turn with `toolContextMaxChars`.
