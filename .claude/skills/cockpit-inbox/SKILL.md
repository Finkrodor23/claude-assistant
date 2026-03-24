---
name: cockpit-inbox
description: Process pending items from the Cockpit dashboard inbox — reads dashboard/data/inbox.jsonl, acts on each item, then clears the file.
argument-hint: "[leave blank to process all pending items]"
---

Processes all queued actions and chat messages submitted from the Cockpit dashboard.

---

## Steps

### 1. Read inbox

Read `dashboard/data/inbox.jsonl`. Each line is a JSON object with:
- `type`: `"action"` (NBA tile click) or `"chat"` (free-form input)
- `prompt`: the text to act on
- `source`: `"nba"` or `"chat"`
- `timestamp`: ISO 8601

If the file is empty or missing, say "Inbox is empty." and stop.

### 2. Process each item in order

For each item:

**type = "action"** (NBA tile from calendar):
- Execute the prompt directly. These are pre-formed instructions like "Book Uber to DEN, leave by 18:00" or "Decline meeting X" or "Copy event Y to work calendar".
- Confirm each action in one line: `✓ [action summary]`

**type = "chat"** (free-form from dashboard chat):
- Treat as a regular user message. Answer or act on it.
- Respond normally.

### 3. Clear the inbox

After all items are processed, overwrite `dashboard/data/inbox.jsonl` with an empty file.

### 4. Confirm

```
Inbox processed · [N] items · [N] actions · [N] chat messages
```
