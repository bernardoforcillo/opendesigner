# Ask the agent: the command palette and the intent inbox

The editor has no model of its own (see [generate.md](generate.md)); an agent connected over MCP does the thinking. The command palette (Ctrl/Cmd+K) is how a person talks to it without leaving the canvas.

## What a person sees

The palette is also the quickest way to the document's own commands (home, new, rename, share, variables, the common exports, theme, pixel snap), so nobody has to remember which menu holds what; they run the same functions as the document menu.

Type in the palette. Commands that match are listed as before. Once something is typed, the last row is always **"Ask the agent: ..."**; it is the only row when no command matches, so a sentence is never a dead end. Ctrl/Cmd+Enter asks the agent even when a command matches.

The request is sent to the document's inbox, and the palette shows the newest few requests with their state: *Waiting for the agent*, *Agent is working*, *Done* (with the agent's short account), *Failed* or *Cancelled*. A request that is waiting or being worked on can be cancelled from the palette.

Without edit access, or when the server cannot be reached, the prompt is copied to the clipboard instead, to paste to the agent by hand (the behaviour before the inbox).

## How it works

1. The palette builds a prompt with `web/src/features/agent`: the person's words plus what they were looking at (document, page, mode, selection, design kit) and how to work (read first, prefer the kit, smallest change, ask when unsure or destructive, never share or protect a document).
2. `PostIntent` stores it as an **intent** on the document's hub (`internal/server/intents.go`). The editor watches the list with `WatchIntents`, a stream that sends the whole list on every change.
3. The agent takes the oldest pending one with the MCP tool `next_intent` (`ClaimIntent`). With `waitSeconds` (up to 55) it waits for one to arrive, so an agent that loops on `next_intent` is driven from the editor.
4. It does the work with the ordinary tools (every edit is an undo step for the person), then calls `finish_intent` with `done` or `failed` and a few sentences saying what it changed, by node name. The person reads that in the palette.

| Tool | What |
|---|---|
| `next_intent { waitSeconds? }` | the oldest waiting request: `id`, `request` (their words), `context` (the prompt the editor built); `none: true` if nothing came |
| `finish_intent { id, status?, summary }` | close it: `done` (default) or `failed`, and the account the person sees |

## Telling the agent the inbox exists

An agent should not need to be briefed. The server's **instructions**, shown by every MCP client on connect, say that people can send requests from the palette and name `next_intent`, `finish_intent` and the prompt `work_requests`. That prompt is the loop: `next_intent` with `waitSeconds: 50`, do the request, `finish_intent`, repeat for a number of minutes (default 10).

## The agent's pointer

While the agent works, people see it: its outline and name on the node it touched (as before) and now also its **pointer**, drawn like any collaborator's cursor, in the middle of that node. Next to its name the tag shows **the request it is working on** ("Claude · round the buttons", cut at 40 characters), on the pointer and on the outline alike. The editor knows which request is whose because `ClaimIntent` records `claimed_by`, the agent's client id, so several agents in one document each show their own. The tag is back to the bare name when the request is closed. The pointer goes away after 4 seconds without an edit and the outline stays. It is the agent's presence state (`has_cursor`, `cursor_x`, `cursor_y`), so it needs no new contract and the editor draws it with the code that draws everyone's cursor. The position adds up the offsets of the frames the node sits in and ignores their rotation: it says where to look, it is not a hit test.

## Rules

- An intent is a request in flight, **not document content**: it is kept in memory next to the hub (at most 20, the oldest closed ones go first; at most 10 may wait), is not undoable and does not survive a server restart.
- Posting, cancelling, claiming and finishing need **edit** access, because they make the agent edit the document; watching needs view access.
- A request cancelled while the agent works cannot be revived: a late `finish_intent` is refused and says so, and the agent should stop.
- Text is limited to 2000 characters, the context to 32 KiB, the summary to 4000.

## Limits

- The server cannot tell whether an agent is listening: a request just waits. An agent that is not looping on `next_intent` has to be pointed at it ("take the next request from the opendesigner inbox").
- A request that an agent claimed and then abandoned stays *working* until the person cancels it.
- The palette shows a quiet footnote under the box: "No agent connected" or "Agent connected: <names>". It reads the presence room (an MCP agent joins it with a client id starting `mcp-`), so it says an agent is in the document, not that it is looping on `next_intent`.
- Several agents on one document take requests in turn; each request goes to exactly one.
- Code: server `internal/server/intents.go`, MCP `internal/mcp/intents.go`, editor `web/src/rpc/intents.ts`, `web/src/store/intents.ts`, `web/src/ui/shell/ActionsPalette.tsx`.
