/**
 * Workbench catalog: pure helpers shared by the Host routes and the tests.
 *
 * Everything here works on plain data and returns new values, so the routes
 * stay thin and `node --test tests/` can cover the shapes without a Host.
 */
import { basename, extname } from 'node:path'
import { randomUUID } from 'node:crypto'

/** Catalog document version; v2 added the explicit `folders` list. */
export const STORE_VERSION = 2

/** The folder a page lands in when the caller does not pick one. */
export const DEFAULT_FOLDER = '未分组'

/** Extensions the page body route renders as HTML. */
export const HTML_EXTENSIONS = new Set(['.html', '.htm'])

/** Extensions the page body route renders through the built-in Markdown view. */
export const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])

/**
 * Build the empty catalog document.
 * @returns a detached catalog.
 */
export function emptyStore() {
  return { version: STORE_VERSION, icon: '', folders: [], pages: [] }
}

/**
 * Classify a page target by its spelling.
 * @param target - URL, same-origin path, or file path.
 * @returns the page kind, or `undefined` when unsupported.
 */
export function kindOfTarget(target) {
  if (/^https?:\/\//i.test(target)) return 'url'
  // Only the plugin's own loopback route is treated as a same-origin page: a
  // bare `/` prefix would also match absolute file paths such as /tmp/a.html.
  if (target.startsWith('/custom-pages/local/')) return 'url'
  const extension = extname(target).toLowerCase()
  if (HTML_EXTENSIONS.has(extension)) return 'html'
  if (MARKDOWN_EXTENSIONS.has(extension)) return 'markdown'
  return undefined
}

/**
 * Coerce one stored record into the current page shape.
 * @param raw - untrusted parsed record.
 * @returns a page, or `undefined` when the record is unusable.
 */
export function normalisePage(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const target = typeof raw.target === 'string' ? raw.target.trim() : ''
  const kind = raw.kind === 'url' || raw.kind === 'markdown' || raw.kind === 'html'
    ? raw.kind
    : kindOfTarget(target)
  if (target === '' || kind === undefined) return undefined
  const title = typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title.trim() : basename(target)
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : randomUUID(),
    title,
    group: typeof raw.group === 'string' && raw.group.trim() !== '' ? raw.group.trim() : DEFAULT_FOLDER,
    kind,
    target,
    note: typeof raw.note === 'string' ? raw.note : '',
    icon: typeof raw.icon === 'string' ? raw.icon.slice(0, 16) : '',
    addedAt: typeof raw.addedAt === 'string' ? raw.addedAt : new Date(0).toISOString(),
  }
}

/**
 * Normalise a folder record; plain strings are accepted from v1 documents.
 * @param raw - untrusted folder entry.
 * @returns `{ name, icon }`, or `undefined` when unusable.
 */
export function normaliseFolder(raw) {
  if (typeof raw === 'string') {
    const name = raw.trim()
    return name === '' ? undefined : { name, icon: '' }
  }
  if (raw === null || typeof raw !== 'object') return undefined
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (name === '') return undefined
  return { name, icon: typeof raw.icon === 'string' ? raw.icon.slice(0, 16) : '' }
}

/**
 * Coerce a parsed catalog document into the current shape, migrating v1.
 * @param parsed - untrusted parsed JSON value.
 * @returns a usable catalog; the empty one when the document is unusable.
 */
export function normaliseStore(parsed) {
  if (parsed === null || typeof parsed !== 'object') return emptyStore()
  const pages = Array.isArray(parsed.pages) ? parsed.pages.map(normalisePage).filter(Boolean) : []
  const folders = []
  const seen = new Set()
  const push = raw => {
    const folder = normaliseFolder(raw)
    if (folder === undefined || seen.has(folder.name)) return
    seen.add(folder.name)
    folders.push(folder)
  }
  if (Array.isArray(parsed.folders)) parsed.folders.forEach(push)
  // v1 documents only carried the group name on each page.
  for (const page of pages) push(page.group)
  const icon = typeof parsed.icon === 'string' ? parsed.icon.slice(0, 16) : ''
  return { version: STORE_VERSION, icon, folders, pages }
}

/**
 * Make sure a folder exists, appending it when missing.
 * @param folders - current folder list.
 * @param name - folder name.
 * @returns a new folder list containing `name`.
 */
export function ensureFolder(folders, name) {
  const wanted = name.trim()
  if (wanted === '' || folders.some(folder => folder.name === wanted)) return folders
  return [...folders, { name: wanted, icon: '' }]
}

/**
 * Add an empty folder.
 * @param folders - current folder list.
 * @param name - folder name.
 * @returns `{ ok: false, reason }` for a blank or duplicate name, else the new list.
 */
export function addFolder(folders, name) {
  const wanted = typeof name === 'string' ? name.trim() : ''
  if (wanted === '') return { ok: false, reason: '文件夹名不能为空' }
  if (folders.some(folder => folder.name === wanted)) return { ok: false, reason: '同名文件夹已存在' }
  return { ok: true, folders: [...folders, { name: wanted, icon: '' }] }
}

/**
 * Delete a folder, moving its pages to the default folder.
 * @param folders - current folder list.
 * @param pages - current page list.
 * @param name - folder to delete.
 * @returns `{ ok: false, reason }` when the folder is missing or is the default, else both lists.
 */
export function removeFolder(folders, pages, name) {
  const wanted = typeof name === 'string' ? name.trim() : ''
  if (wanted === DEFAULT_FOLDER) return { ok: false, reason: '默认文件夹不能删除' }
  if (!folders.some(folder => folder.name === wanted)) return { ok: false, reason: '文件夹不存在' }
  const nextFolders = folders.filter(folder => folder.name !== wanted)
  const nextPages = pages.map(page => (page.group === wanted ? { ...page, group: DEFAULT_FOLDER } : page))
  return { ok: true, folders: nextFolders, pages: nextPages }
}

/**
 * Move one folder one slot up or down.
 * @param folders - current folder list.
 * @param name - folder to move.
 * @param direction - `'up'` or `'down'`.
 * @returns `{ ok: false, reason }` when impossible, else the new list.
 */
export function reorderFolder(folders, name, direction) {
  const index = folders.findIndex(folder => folder.name === name)
  if (index === -1) return { ok: false, reason: '文件夹不存在' }
  if (direction !== 'up' && direction !== 'down') return { ok: false, reason: 'direction 只能是 up 或 down' }
  const target = direction === 'up' ? index - 1 : index + 1
  if (target < 0 || target >= folders.length) return { ok: true, moved: false, folders }
  const next = [...folders]
  next[index] = folders[target]
  next[target] = folders[index]
  return { ok: true, moved: true, folders: next }
}

/**
 * Move one page into another folder, landing it at the end of that folder.
 * @param pages - current page list.
 * @param id - page to move.
 * @param folder - destination folder name.
 * @returns `{ ok: false, reason }` when the page is unknown, else the new list.
 */
export function movePageToFolder(pages, id, folder) {
  const index = pages.findIndex(page => page.id === id)
  if (index === -1) return { ok: false, reason: '页面不存在' }
  const wanted = typeof folder === 'string' ? folder.trim() : ''
  if (wanted === '') return { ok: false, reason: '目标文件夹不能为空' }
  if (pages[index].group === wanted) return { ok: true, moved: false, pages }
  const next = [...pages]
  next[index] = { ...pages[index], group: wanted }
  // Group order is array order, so drop the page at the end of its new group.
  const [moved] = next.splice(index, 1)
  let insertAt = next.length
  for (let i = next.length - 1; i >= 0; i -= 1) {
    if (next[i].group === wanted) { insertAt = i + 1; break }
  }
  next.splice(insertAt, 0, moved)
  return { ok: true, moved: true, pages: next }
}

/**
 * Move one page one slot up or down within its own group.
 * @param pages - current page list.
 * @param id - page to move.
 * @param direction - `'up'` or `'down'`.
 * @returns `{ ok: false, reason }` when the page is unknown, else the new list.
 */
export function reorderWithinGroup(pages, id, direction) {
  const index = pages.findIndex(page => page.id === id)
  if (index === -1) return { ok: false, reason: '页面不存在' }
  if (direction !== 'up' && direction !== 'down') return { ok: false, reason: 'direction 只能是 up 或 down' }
  const group = pages[index].group
  let target = -1
  if (direction === 'up') {
    for (let i = index - 1; i >= 0; i -= 1) {
      if (pages[i].group === group) { target = i; break }
    }
  } else {
    for (let i = index + 1; i < pages.length; i += 1) {
      if (pages[i].group === group) { target = i; break }
    }
  }
  if (target === -1) return { ok: true, moved: false, pages }
  const next = [...pages]
  next[index] = pages[target]
  next[target] = pages[index]
  return { ok: true, moved: true, pages: next }
}

/**
 * Move one page in front of another page of the same group.
 * @param pages - current page list.
 * @param id - page being dragged.
 * @param targetId - page it was dropped on.
 * @returns `{ ok: false, reason }` when impossible, else the new list.
 */
export function moveBeforeInGroup(pages, id, targetId) {
  const from = pages.findIndex(page => page.id === id)
  const to = pages.findIndex(page => page.id === targetId)
  if (from === -1 || to === -1) return { ok: false, reason: '页面不存在' }
  if (from === to) return { ok: true, moved: false, pages }
  if (pages[from].group !== pages[to].group) return { ok: false, reason: '不能跨分组拖动' }
  const next = [...pages]
  const [moved] = next.splice(from, 1)
  const insertAt = next.findIndex(page => page.id === targetId)
  next.splice(insertAt === -1 ? next.length : insertAt, 0, moved)
  return { ok: true, moved: true, pages: next }
}
