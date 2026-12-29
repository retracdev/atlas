# History

Searches and reads the Atlas conversation beyond the recent messages each turn includes. Built in, read-only, and the reference implementation for a tool that uses an Atlas service (`conversation:read`).

## Actions

| Action   | Access | What it does                                                                                                                                          |
| -------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search   | read   | Messages containing every word of a query, newest first: id, time, role and an excerpt. Filter by role and time.                                      |
| Retrieve | read   | Messages in full, oldest first: by ids from a search, around one message, or from a stretch of time. Atlas's messages name the model that wrote them. |
| Models   | read   | Turns and working time per model and per Fusion mode, and every switch: when, from what to what, and whether Atlas, the user or a break caused it.    |

## How it works

History reads the conversation Atlas already stores, through the same full-text index thread search uses. It copies nothing, keeps no data of its own, and cannot change or delete messages. Results are bounded: at most 20 search hits, 40 retrieved messages, 4,000 characters per message and about 24,000 characters per call; the result says how many messages it left out.

Deleting a memory does not touch History, and History never prunes the conversation.

## Configuration

None. Disable it with `"disabledTools": ["history"]` in `<atlas data>/config.json`.
