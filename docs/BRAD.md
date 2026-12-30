# Brad

Brad is the in-app assistant for ScaleOs. Ultron was the design source. The product name, tenant boundary and tools are ScaleOs's.

## Who Brad belongs to

Every Brad row is keyed by `organization_id` + `user_id`.

- One user's key, memory, chat and inbox are invisible to every other user.
- Brad tools run with the signed-in user's permissions.
- Super Brad in the Owner Console is a different assistant. It sees workspace account summaries, plans and feature switches. It does not see customer content.

## Runtime pieces

| Piece | File | Job |
| --- | --- | --- |
| Dock and panel | `apps/web/src/components/brad/BradDock.tsx` | Open, drag, chat, listen, speak, inbox announce |
| Launcher | `apps/web/src/components/brad/BradLauncher.tsx` | Mount Brad when `brad.assistant` is on |
| Orb | `apps/web/src/components/brad/BradOrb.tsx` | Canvas neural animation |
| Settings | `apps/web/src/components/brad/BradSettings.tsx` | Key, memory, clear chat |
| Speech helpers | `apps/web/src/lib/brad-listen.ts` | Recognizer, mic unlock, transcript parse |
| Voice effect | `apps/web/src/lib/brad-voice.ts` | Ultron metallic filter |
| HTTP API | `apps/api/src/brad/brad.controller.ts` | Status, key, chat, inbox, speak |
| Brain | `apps/api/src/brad/brad.service.ts` | Tools, confirmation, memory, shares |
| Gemini | `apps/api/src/brad/brad-gemini.ts` | Model fallback and function calls |
| Super Brad API | `apps/api/src/console/console-brad.service.ts` | Owner Console chat |
| Super Brad UI | `apps/console/src/components/OwnerBrad.tsx` | Owner Console panel |

## Voice listen algorithm

1. The user clicks the Brad orb. That click is the browser gesture Chrome needs.
2. The dock asks for microphone access and starts a speech recognizer immediately.
3. The panel loads `/brad/status`. If a key and voice input are on, it attaches result handlers to that recognizer.
4. The header says **Listening…** only after recognition has started or the primed recognizer is adopted.
5. Interim words appear as `Heard: …`. A final sentence is sent as a spoken chat message.
6. After Brad answers, listening starts again unless a yes/no confirmation is waiting.
7. If Chrome stops recognition, Brad starts it again while the panel still wants to listen.

If the header says Listening and nothing is heard, the usual causes are: microphone blocked, no Gemini key, or the browser speech service failed. Settings → Brad holds the key.

## Chat algorithm

1. `POST /brad/chat` loads the user's Gemini key and counts the monthly Brad limit.
2. The service builds a system prompt: persona, rules, memory facts, and a live workspace snapshot.
3. Gemini may call tools for up to five rounds.
4. Read tools run immediately.
5. Write tools create a `brad_actions` row and return a yes/no card.
6. `POST /brad/actions/:id/confirm` re-checks permission and then performs the write.
7. History is stored when `brad.history` is on.

`show it` is handled before Gemini: Brad opens the latest inbox item and reads it.

## Tools

Read tools include clients, leads, proposals, contracts, projects, tasks, invoices, money summary, workspace status, people, teams, departments, memories and inbox.

Write tools include create client/lead/project/task, log time, send email, remember, and `share_with_brad`.

`workspace_status` returns counts the user is allowed to see: clients, leads, proposals, projects, open tasks, logged minutes, unpaid invoices.

## Memory

- `remember` stores a fact after yes.
- Facts are injected into later prompts.
- Settings → Brad lists and forgets memories.
- Secrets matching the password/card pattern are refused.

## Collaboration algorithm

1. A user tells Brad to send a message, task, asset or information to a person, a team, or everyone.
2. Brad prepares `share_with_brad` and waits for yes.
3. The service resolves recipients inside the same workspace and writes one `brad_shares` row per receiver.
4. The receiver's Brad polls `GET /brad/inbox`.
5. For a `pending` item, Brad speaks: `Urgent.` when marked, then `{Name} sent this {kind}. Say show it.`
6. The item is marked `spoken`.
7. When the receiver says `show it`, Brad reads the title and body and marks the item `shown`.

Shares never cross workspaces.

## Data Brad can see

Brad sees what the signed-in user can already open in the panel, plus that user's own memory, history and inbox. New records created in the account become visible on the next status, find or snapshot call. Brad does not read another workspace.

## Super Brad

Owner Console → Super Brad. The owner pastes a Gemini key into the console process. Super Brad answers from workspaces, plans and feature switches.

## Settings

Settings → Brad holds:

- Gemini key save/remove
- Memory list
- Clear chat
- Keep on top explanation

Those controls are no longer in the floating Brad footer.
