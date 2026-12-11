# Accessibility check (branch n-axe)

New Horizon was checked with [axe-core](https://github.com/dequelabs/axe-core) 4.14.1 (run in jsdom on the
build machine, not part of the app or its dependencies) plus a manual pass for what axe can't see
(focus order, keyboard traps, live regions, heading levels, colour contrast).

## Automated: axe-core in jsdom

Every state below was opened in jsdom with all of New Horizon's style sheets and scripts, then axe ran with
all rules except `color-contrast` (jsdom has no real layout or colours, so contrast was checked by hand, below).
axe 4.7 and later no longer report duplicate ids, so the script counts those itself (none found).

| State | Before (rule × elements) | After |
|---|---|---|
| Start screen | aria-allowed-role ×1 | 0 |
| Chat with answers (thinking box, code block, table, tool card, failed answer) | aria-allowed-role ×1 | 0 |
| Menu: Tools | aria-allowed-role ×1, aria-required-children ×1 | 0 |
| Menu: model | aria-allowed-role ×1, aria-required-children ×1 | 0 |
| Menu: Chat options | aria-allowed-role ×1 | 0 |
| Menu: More (sidebar) | aria-allowed-role ×1 | 0 |
| "+" with attachments | aria-allowed-role ×1 | 0 |
| Panels: Settings, Models, Plugins, Projects (and its new project form), Use in browser, Share online (and "My own domain"), API keys, Keyboard shortcuts, Ask a folder | aria-allowed-role ×1 each | 0 |
| Side panels: preview, terminal, canvas, code | aria-allowed-role ×1 each | 0 |
| Licence ended screen, Settings licence key row | aria-allowed-role ×1 each | 0 |
| Workspace mode, Tools on, sidebar update and download boxes, mobile chat list open | aria-allowed-role ×1 each | 0 |
| Web mode (start and chat) | aria-allowed-role ×1 each | 0 |
| Website: index.html, privacy.html | 0 | 0 |
| **Total (32 states)** | **32 elements** | **0** |

The two axe findings:
- **"+" attach button** was a `<label role="button">` around the file field (a label can't take the button role).
  It is now a real `<button>` (same id, same look) with the hidden file field next to it.
- **Tools and model menus** had controls that weren't menu items (Open terminal, Manage plugins, Use in browser,
  Download all, Manage models, and the Tools switches). a11y.js now gives every button in a `role="menu"`
  the `menuitem` role and every switch `menuitemcheckbox`, also when a menu is redrawn.

## Manual pass (things axe can't judge)

| Problem | Fix |
|---|---|
| The status line ("Starting the AI…", "Running on this computer", errors) changed silently | `role="status"`; it only writes a new text when it changes, so nothing is read twice |
| Error and result lines in panels (plugins, share, API, browser, project form, canvas, licence key) appeared silently | `role="status"` (lines a panel redraws every few seconds are left out on purpose) |
| The download bar was only a coloured bar | `role="progressbar"` with its value, named "Download progress" |
| The Tools button showed a number that its name didn't say | its name is "Tools, 2 on" while tools are on |
| A chat had no heading at all once the start screen was gone | the chat title is a level 1 heading |
| In Settings, parts other scripts add inside a group (Memory, Web search, Preview, Coder, Voice) were the same level as the group | they are read as level 4, under their group's level 3 |
| Closing a side panel (canvas, preview, terminal, code) from inside it lost the focus | focus goes back to where you were when it opened |
| The code canvas kept Tab (it types a tab): a keyboard trap forward | Esc then Tab leaves the box; listed in Keyboard shortcuts |
| A made picture opened in the side panel only by mouse | it is a focusable button (Enter or Space) |

Checked and fine: dialogs (all named, modal, focus kept inside and given back), menus (arrow keys, Escape,
focus back to the button), labels on every field, names on every icon button, lists, landmarks, no duplicate
ids, focus rings on everything you can reach with Tab, the website's landmarks, headings and live chat.

## Colour contrast (light and dark)

Worked out from the CSS variables (and the few fixed colours) with the WCAG formula: 4.5:1 for text,
3:1 for large text and the edges of controls. The fixes are in `src/a11y.css` (loaded last) and stay close
to the New Horizon blues.

| Theme | Text / part | On | Before | After |
|---|---|---|---|---|
| light | `--faint` (hints, dates) | accent-soft, code-bg | 4.41, 4.45 | 4.91, 4.94 (`#56678C`) |
| light | `--ok` green | accent-soft, code-bg | 4.35, 4.38 | 4.71+ (`#137A3A`) |
| light | `--warn` amber (warnings) | accent-soft, code-bg | 4.36, 4.39 | 4.89+ (`#A84D08`) |
| light | `--bad` red (errors, Delete) | page, accent-soft | 4.46, 4.19 | 5.30, 4.98 (`#C81E1E`) |
| light | `--brand` blue as text | accent-soft | 4.48 | 4.69 (`#2360E6`) |
| light | sidebar search hint | sidebar blue | 4.26 | 5.25 (no extra fading) |
| light, dark | file name in your own message (`#DBEAFE`) | blue bubble | 4.24 | 5.17 (white) |
| dark | `--brand` blue as text (links, Retry, tags) | surface-2, accent-soft, code-bg | 4.44, 4.00, 3.93 | 5.52, 4.98, 4.89 (`#5B95F8`) |
| dark | white on "New chat" and the update button | `#3B82F6` (start of the gradient) | 3.68 | 5.17 (`#2563EB`) |
| dark | white mic icon while recording | `--bad` `#F87171` | 2.77 | 4.83 (`#DC2626`) |
| light | edge of text boxes, list boxes and the message box | page, panel | 1.38 to 1.49 | 3.06 to 3.32 (`--field-line #7D8DB3`) |
| dark | same | page, panel | 1.51 to 1.80 | 3.39 to 4.04 (`--field-line #5570B4`) |
| website | white on "Download free" (gradient top `#4B8DF8`) | | 3.25 | 4.57 (`#2D6FEC`) |

Already fine before this pass: white on the blue buttons and your messages (5.2:1 or better; dark already used
`--brand-2`), `--ink`, `--soft`, `--muted`, `--accent-text`, sidebar text, code block colours, terminal colours,
status colours on the sidebar, the focus ring, and the website's text colours (`--faint` 5.7:1 or better).
Thin decorative lines (`--line`, `--line-strong` for separators, quotes and the thinking box) are not
controls and were left as they are.

## Not checked here

- A real screen reader (NVDA, VoiceOver, Orca) and real browsers: everything above ran in jsdom.
- Text over see-through or animated layers (the sunrise picture, gradients, blur) was judged from the solid
  colours under it.
- The website was checked without its scripts running (download box filled in, live demo answers).

## Running it again

The axe script lives outside the repo (it needs `npm install axe-core jsdom`, which the app doesn't use):
`node run.mjs <label>` prints the counts per state and writes every finding to `out-<label>.json`;
`node contrast.mjs src/styles.css src/a11y.css` prints every theme colour pair under 4.5:1.
