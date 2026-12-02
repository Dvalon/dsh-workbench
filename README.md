# Workbench

[![test](https://github.com/Dvalon/dsh-workbench/actions/workflows/test.yml/badge.svg)](https://github.com/Dvalon/dsh-workbench/actions/workflows/test.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A collapsible page library for the **DeepSeek Harness (DSH) Web** sidebar. It collects the
HTML pages, Markdown documents and local services you build in any workspace, opens each one
as a right-sidebar tab next to the conversation, and lets the agent manage it for you.

![Workbench](docs/preview.svg)

## What it does

- **First run is not empty.** A fresh profile starts with an `Example` folder containing a
  bundled **User Guide** page, so the plugin explains itself.
- **One shelf in the left taskbar.** Clicking it docks as a right-sidebar tab instead of
  replacing the conversation, so you keep chatting while a page is open.
- **Pages stay live.** HTML/Markdown files are read from disk on every load, so editing a
  file and hitting reload shows the new content.
- **Folders are first-class.** Create, delete, reorder folders, set an emoji icon, drag pages
  between them. Empty folders are allowed.
- **The agent can do the same.** The `custom_pages` tool exposes `add`, `list`, `remove`,
  `update`, `folder-create`, `folder-remove`, `folder-move` and `page-move`.
- **Safe by default.** Mutations need a same-origin marker plus a per-process session token;
  writes are revision-checked (a stale tab gets a clear 409 instead of overwriting), every
  write rotates a backup, and deleting a page can be undone for 8 seconds.

## Install

```bash
dsh plugin --profile web add dsh-workbench
```

Or link a checkout while developing:

```bash
dsh plugin --profile web add link:/path/to/dsh-workbench
```

## Usage

1. **＋ 页面** in the panel header: paste an absolute path or an `https://` URL, give it a
   title and a folder (a new folder name creates the folder).
2. A page opens as a tab in the right sidebar; the tab bar has a reload button.
3. The **⋯** menu on a row has move up/down, rename, icon, move-to-folder, open in browser
   and remove (with undo).
4. The **⋯** menu on a folder has move up/down, icon and delete (its pages fall back to
   `未分组`).
5. The header **⋯** lists rotated catalog backups you can restore.

## Local services

A page can point at a loopback service and be served same-origin, so it follows whichever
host and network opened the GUI:

```
custom_pages(action: "add", title: "Picker", target: "/custom-pages/local/8765/")
```

Only ports listed in `proxyPorts` may be proxied; everything else is a 403.

```yaml
- id: workbench
  name: dsh-workbench
  config:
    proxyPorts: [8765]
```

The proxied app must use **relative** links (`fetch('submit')`, `href="?p=2"`) rather than
root-absolute ones, because it is mounted under a path prefix.

## Data

| File | Contents |
| --- | --- |
| `data/custom-pages.json` | The catalog: `icon`, `folders[]`, `pages[]` (v2). |
| `data/custom-pages.json.bak1..3` | The last three documents, rotated on every write. |
| `data/custom-pages.undo.json` | Recent deletions, so undo survives a restart. |

The store is profile-scoped, never part of a session log.

## Development

```bash
node --test tests/store.test.mjs tests/routes.test.mjs tests/client.test.mjs
```

- `store.js` — pure catalog helpers (normalise, folders, ordering, moves).
- `tests/routes.test.mjs` — boots the Host half against a temporary profile and drives its
  HTTP routes.
- `tests/client.test.mjs` — loads the browser bundle in a VM and asserts the registrations.

## Security notes

- File pages run in a sandboxed iframe with an opaque origin (scripts run, but they cannot
  read the app's DOM or cookies).
- Proxied local services are same-origin by necessity; treat them as trusted code, because a
  same-origin page can call the catalog routes.
- The session token raises the bar for cross-site requests; it is not a defence against a
  malicious page you deliberately proxied.

## License

MIT
