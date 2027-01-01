# AI

[中文](../../product/assistant.md) · English

Describes the behavior of AI recognition, agenda generation, the assistant, external services and access from other AI apps. For the implementation, see [AI and the assistant](../../design/ai.md) (in Chinese).

## Setup

In 「设置 → AI」 (Settings → AI), choose a provider or enter the address of an OpenAI-compatible API, then fill in the model and key. On Windows and Android, the native layer sends the requests; the Web version is subject to cross-origin restrictions.

- Choosing a provider fills in the API address.
- Click the arrow in the model box to load the model list from the service and pick one, or type a name directly.
- The key and model are saved separately for each service and restored when you switch back to it. Custom addresses you have used are listed in the provider menu and can be removed.
- Keys are never exported, are stored encrypted on Windows and Android, and are sent only to the service they were saved for. A saved key shows its last 4 characters, except keys shorter than 12 characters. The key can be left empty for local services such as Ollama and LM Studio.
- 「测试连接」 (Test connection) reports whether the service supports function calling and streaming.

## Entry points

| Entry | Behavior |
|---|---|
| Recognize a timetable | From pasted text or a timetable image. The result goes to the import preview |
| Recognize exams | From pasted text or a screenshot of an exam schedule. The result goes to the exam preview |
| Generate agenda items | Creates drafts from a description or an image of a notice, and saves those you select and confirm. Locations of events and homework go into the note |
| Assistant | Open it from the desktop sidebar, the top of the timetable on a phone, or the 「＋」 menu. Ask about your timetable, agenda, statistics and settings, or request changes |

## Assistant

### Rules for changes

1. When a change is needed, the assistant lists a plan first. It runs only after you select the steps, and you can also discard it. The plan of each turn runs separately.
2. A snapshot is taken automatically before running, so everything can be undone at once.
3. Steps run in order and stop at the first failure.
4. Deleting a semester, restoring a snapshot and downloading from WebDAV are high-risk. They are marked in red and confirmed again.

The assistant cannot read or write passwords and keys, clear the database, install updates or pair new devices.

### Layout

| Window width | Form |
|---|---|
| 900px and wider | Docked on the right, next to the page. Stays open after the assistant switches pages |
| Below 900px | Full screen. Closes after the assistant switches pages |

Select the entry point again, use the close button or press Esc to hide the docked panel. Unsent text is kept.

### Conversations

Conversations are stored only on this device and are not included in backups or sync.

- You can keep several conversations and switch between, rename or delete them in the list. The limit is 50 conversations of 200 messages each, beyond which the oldest are deleted.
- Stopping a reply keeps what has been received. A turn that failed or was stopped can be retried, and one that ran out of steps can be continued.
- You can regenerate the last reply, or edit an earlier message and send it again. Resending deletes the conversation after that message but does not undo actions already carried out.
- For older turns, only questions and answers are given to the model, not intermediate lookups. Results of a plan, reasons for failure and discarded plans are passed to the model with your next message.

## External services (MCP)

The assistant can call external services added by the user. This is available only in the dev and beta versions and is not shown in the release version.

- Add them in 「设置 → AI」 (Settings → AI). A remote service needs an address and access token and works on all three platforms. A local program needs a program, arguments and environment variables, and works only on Windows.
- Saving first connects and fetches the tool list, where tools can be turned on or off one by one. The assistant can use up to 40 enabled tools.
- Before every call, the service, the tool and the full arguments to be sent are shown. Choose 「允许这次」 (Allow once), 「允许，以后不再询问」 (Allow and don't ask again) or 「拒绝」 (Deny). You are asked again if the tool's definition changes.
- External actions cannot be undone with 「恢复快照」 (Restore snapshot).
- After changing the address, program or arguments, the saved token and "don't ask again" choices no longer apply.
- A local program starts when it is saved, its tools are refreshed or it is called. It ends after 5 idle minutes, or when it is disabled or the interface reloads.
- Public addresses used with a token must be https.
- Local programs are not started while DawnTick is running as administrator.
- Services that require signing in through a web page are not supported. The Web version is subject to cross-origin restrictions.

## Access from other AI apps

Other AI apps that support MCP, such as Claude Desktop and Claude Code, can look up and change the timetable and agenda in DawnTick. This works on Windows and Android. It is available only in the dev and beta versions and is not shown in the release version.

- Turn it on in 「设置 → AI」 (Settings → AI). It is off by default. Then copy the configuration and paste it into the AI app. The configuration contains an access token, so do not share it.
- Windows accepts only apps on the same computer by default, and devices on the LAN can be allowed separately. Android accepts devices on the same LAN. LAN traffic is not encrypted, so do not use it on public networks.
- DawnTick must keep running on Windows, and may stay in the tray. On Android it must be open in the foreground.
- Timetables, agenda items, semesters, free time and statistics can be looked up. What the AI app reads, including notes, is sent to its provider.
- New courses, class times, periods, extra lessons and agenda items are written directly. Editing, deleting, rescheduling, marking as done and similar changes open a confirmation in DawnTick, where each can be selected. They expire if not handled within 10 minutes. Switching the current semester while they wait does not matter: changes are written to the semester that was current when they were submitted.
- A snapshot is taken before writing, and 「恢复快照」 (Restore snapshot) can undo the changes.
- Settings, passwords and keys cannot be read or changed. Restoring snapshots, exporting, syncing and deleting a semester are not available.
- The settings page can replace the token, change the port and show the access log of the current run. Copy the configuration again after replacing the token.
- Web and mobile AI apps usually require a public address and cannot connect directly.
