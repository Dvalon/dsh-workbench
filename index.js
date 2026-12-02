/**
 * 工作台 (Workbench) — Host half.
 *
 * Owns one durable catalog of pages the operator built in other workspaces:
 * standalone `.html` files, `.md` files, or a local/remote `http(s)` page such
 * as the small server a workspace runs. The Client half renders the shelf in
 * the left taskbar and opens one page per right-Sidebar tab; this half answers
 * the catalog, the page body, page-relative assets, and registers the
 * model-facing `custom_pages` tool so an agent anywhere can add a page after
 * the operator says "把这个页面加入工作台".
 *
 * Pages are read from disk on every request, so editing the file and reloading
 * the tab shows the new content without re-adding it. The catalog itself is a
 * JSON document under the profile's data directory; it survives upgrades and
 * is never part of a Session log, because it describes the operator's shelf,
 * not one conversation.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { DEFAULT_FOLDER, STORE_VERSION, addFolder, emptyStore, ensureFolder, kindOfTarget, moveBeforeInGroup, movePageToFolder, normaliseStore, removeFolder, reorderFolder, reorderWithinGroup } from './store.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

/** Mounted path prefix; the Client half fetches the same literal paths. */
const ROUTE_PREFIX = '/custom-pages'

/** Host services this plugin cannot work without. */
export const inject = ['webServer', 'tools']

/** Hard cap on a JSON mutation body; the catalog is small by construction. */
const MAX_BODY_BYTES = 32 * 1024

/** Content types for page-relative assets. */
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
}

/** One stored page as the Client and the tool see it. */
const PAGE_PROPERTIES = {
  id: { type: 'string' },
  title: { type: 'string' },
  group: { type: 'string' },
  kind: { type: 'string', enum: ['html', 'markdown', 'url'] },
  target: { type: 'string' },
  note: { type: 'string' },
  addedAt: { type: 'string' },
}

const PAGE_SCHEMA = { type: 'object', additionalProperties: false, properties: PAGE_PROPERTIES }

/** Canonical JSON Schema for the tool's value, shared by every action. */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  properties: {
    ok: { type: 'boolean' },
    action: { type: 'string' },
    page: PAGE_SCHEMA,
    pages: { type: 'array', items: PAGE_SCHEMA },
    message: { type: 'string' },
  },
}

/** Tool parameter schema; `defineTool` is unavailable to a linked local bundle, so this is plain JSON Schema. */
const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: {
      type: 'string',
      enum: ['add', 'list', 'remove', 'update', 'folder-create', 'folder-remove', 'folder-move', 'page-move'],
      description: 'add a page, list stored pages and folders, remove one, rename/re-group one, or manage folders.',
    },
    title: { type: 'string', description: 'Page title shown in the shelf. Required for `add` and `update`.' },
    target: {
      type: 'string',
      description: 'For `add`: an absolute path to a .html/.md file, an http(s) URL, or a root-relative path such as /custom-pages/local/8765/ (served same-origin through this plugin). A relative path resolves against the calling session working directory.',
    },
    group: { type: 'string', description: 'Workspace/category group heading. Defaults to the owning DSH workspace title, else the parent folder or URL host.' },
    note: { type: 'string', description: 'One optional line shown under the title.' },
    icon: { type: 'string', description: 'An emoji used as the page icon, for example 📊. Empty restores the file-type icon.' },
    id: { type: 'string', description: 'Stored page id, or its exact title, for `remove` and `update`.' },
  },
  required: ['action'],
}

const TOOL_DESCRIPTION = [
  'Manage 工作台 (the Workbench, formerly 页面库): a collapsible page library in the left taskbar of the DSH Web UI,',
  'whose pages open as tabs in the right sidebar. Use `action: add` when the operator asks to add a page',
  'built in this or another workspace, for example "把这个页面加入工作台". Pages can be a standalone',
  '.html file, a .md file, a local server URL such as http://127.0.0.1:8765/, or /custom-pages/local/<port>/',
  'which proxies that loopback port same-origin so the page follows whichever host and network the GUI is opened on.',
  'Use `list` to show what is stored, `remove` to drop one entry (the file itself is untouched),',
  'and `update` to rename or re-group one entry.',
  'Folders are managed with `folder-create`, `folder-remove`, `folder-move` (name + direction), and a page is moved with `page-move` (id + folder).',
  'The catalog lives on the Host, so this tool works from any workspace; a relative `target` resolves',
  'against the calling session working directory.',
].join(' ')

/** Folder the first-run example lives in. */
const SEED_FOLDER = 'Example'

/**
 * Build the first-run catalog: one example folder and a bundled user guide.
 * @returns a fresh catalog document.
 */
function buildSeedStore() {
  return {
    version: STORE_VERSION,
    icon: '',
    folders: [{ name: SEED_FOLDER, icon: '🧭' }],
    pages: [{
      id: randomUUID(),
      title: 'User Guide',
      group: SEED_FOLDER,
      kind: 'html',
      target: fileURLToPath(new URL('./docs/user-guide.html', import.meta.url)),
      note: '',
      icon: '📖',
      addedAt: new Date().toISOString(),
    }],
  }
}

/**
 * Write the first-run catalog when the profile has none yet.
 * @param storeFile - absolute catalog path.
 * @returns whether a document was written.
 */
function seedIfMissing(storeFile) {
  if (existsSync(storeFile)) return false
  mkdirSync(dirname(storeFile), { recursive: true })
  writeFileSync(storeFile, `${JSON.stringify(buildSeedStore(), null, 2)}\n`, 'utf8')
  return true
}

/**
 * Resolve the catalog file for this profile.
 * @param ctx - Host context.
 * @returns absolute store path.
 */
function storePathOf(ctx) {
  const profile = ctx.get('profileContext')
  if (profile !== undefined && typeof profile.dir === 'string') {
    return join(profile.dir, 'data', 'custom-pages.json')
  }
  return join(homedir(), '.dsh', 'data', 'custom-pages.json')
}

/**
 * Read the catalog, tolerating a missing or damaged document.
 * @param storeFile - absolute store path.
 * @returns the catalog; the empty one when nothing readable exists.
 */
async function readStore(storeFile) {
  let text
  try {
    text = await readFile(storeFile, 'utf8')
  } catch {
    const empty = emptyStore()
    empty.rev = ''
    return empty
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    const empty = emptyStore()
    empty.rev = ''
    return empty
  }
  const store = normaliseStore(parsed)
  store.rev = createHash('sha256').update(text).digest('hex').slice(0, 16)
  return store
}

/**
 * Replace the catalog atomically so a crash never truncates it.
 * @param storeFile - absolute store path.
 * @param store - next catalog document.
 * @returns resolution after the rename commits.
 */
async function writeStore(storeFile, store) {
  await mkdir(dirname(storeFile), { recursive: true })
  // Keep the last three documents; a torn or fat-fingered write is recoverable.
  try {
    const current = await readFile(storeFile)
    for (let slot = 2; slot >= 1; slot -= 1) {
      try { await rename(`${storeFile}.bak${slot}`, `${storeFile}.bak${slot + 1}`) } catch { /* no earlier slot */ }
    }
    await writeFile(`${storeFile}.bak1`, current)
  } catch {
    // First write: nothing to rotate.
  }
  const { rev: _rev, ...document } = store
  const temporary = `${storeFile}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
  await rename(temporary, storeFile)
}

/**
 * Answer one JSON response.
 * @param res - response owner.
 * @param status - HTTP status.
 * @param value - JSON-serialisable payload.
 * @returns nothing; the response is complete on return.
 */

/**
 * Forward one same-origin page request to a loopback port.
 * @param req - incoming request.
 * @param res - response owner.
 * @param tail - `<port>` or `<port>/<rest>` after the local route prefix.
 * @param search - the incoming query string, including its leading `?`.
 * @returns resolves when the upstream exchange ends.
 */
function proxyLoopback(req, res, tail, search, allowedPorts) {
  return new Promise(resolve => {
    const slash = tail.indexOf('/')
    const portText = slash === -1 ? tail : tail.slice(0, slash)
    const rest = slash === -1 ? '/' : tail.slice(slash)
    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      sendJson(res, 400, { ok: false, message: '本机端口无效' })
      resolve()
      return
    }
    if (allowedPorts !== undefined && !allowedPorts.includes(port)) {
      sendJson(res, 403, { ok: false, message: `端口 ${port} 不在 proxyPorts 允许列表里` })
      resolve()
      return
    }
    const upstream = httpRequest({
      host: '127.0.0.1',
      port,
      method: req.method,
      path: rest + search,
      headers: { ...req.headers, host: `127.0.0.1:${port}` },
    }, up => {
      res.writeHead(up.statusCode ?? 502, up.headers)
      up.pipe(res)
      up.on('end', resolve)
      up.on('error', resolve)
    })
    upstream.on('error', () => {
      if (!res.headersSent) sendJson(res, 502, { ok: false, message: `本机 ${port} 端口没有服务在监听` })
      else res.end()
      resolve()
    })
    req.pipe(upstream)
  })
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(body)),
  })
  res.end(body)
}

/**
 * Escape text for HTML element content and attribute values.
 * @param value - raw text.
 * @returns escaped text.
 */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

/**
 * Collect one request body with a hard size cap.
 * @param req - incoming request.
 * @returns the decoded body text.
 */
async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Render a standalone error page for the iframe.
 * @param status - HTTP status.
 * @param title - headline.
 * @param detail - explanatory line.
 * @param res - response owner.
 * @returns nothing.
 */
function sendErrorPage(res, status, title, detail) {
  const body = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111318;color:#e6e8ee;font:14px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:520px;padding:32px;border:1px solid #2a2e39;border-radius:12px;background:#171a21}h1{margin:0 0 8px;font-size:16px}p{margin:0;color:#a8adba}</style>
</head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></main></body></html>`
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

/**
 * Turn inline Markdown emphasis/links into HTML, after escaping.
 * @param value - one line of Markdown.
 * @returns HTML for that line.
 */
function renderInline(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>')
}

/**
 * Render the built-in Markdown view: headings, lists, fences, quotes, rules,
 * and paragraphs. Deliberately small; a page that needs more should be HTML.
 * @param markdown - source text.
 * @returns a complete standalone HTML document.
 */
function renderMarkdownDocument(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    const fence = /^\s*```\s*([\w+-]*)\s*$/.exec(line)
    if (fence !== null) {
      index += 1
      const code = []
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        code.push(lines[index])
        index += 1
      }
      index += 1
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading !== null) {
      const level = heading[1].length
      out.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`)
      index += 1
      continue
    }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      out.push('<hr>')
      index += 1
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      const quote = []
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ''))
        index += 1
      }
      out.push(`<blockquote>${quote.map(part => `<p>${renderInline(part)}</p>`).join('')}</blockquote>`)
      continue
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (bullet !== null || ordered !== null) {
      const tag = bullet !== null ? 'ul' : 'ol'
      const pattern = bullet !== null ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/
      const items = []
      while (index < lines.length) {
        const match = pattern.exec(lines[index])
        if (match === null) break
        items.push(`<li>${renderInline(match[1])}</li>`)
        index += 1
      }
      out.push(`<${tag}>${items.join('')}</${tag}>`)
      continue
    }
    if (line.trim() === '') {
      index += 1
      continue
    }
    const paragraph = []
    while (index < lines.length && lines[index].trim() !== '' && !/^\s*```/.test(lines[index])
      && !/^(#{1,6})\s+/.test(lines[index]) && !/^\s*[-*+]\s+/.test(lines[index]) && !/^\s*\d+[.)]\s+/.test(lines[index])) {
      paragraph.push(lines[index])
      index += 1
    }
    out.push(`<p>${paragraph.map(renderInline).join('<br>')}</p>`)
  }
  const title = /^\s*#\s+(.+)$/m.exec(markdown)
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title === null ? '页面' : title[1])}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 28px 32px 48px; background: Canvas; color: CanvasText;
    font: 15px/1.7 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans CJK SC", sans-serif; }
  main { max-width: 860px; margin: 0 auto; }
  h1,h2,h3,h4 { line-height: 1.3; margin: 1.6em 0 .6em; }
  h1 { font-size: 1.7em; margin-top: 0; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .92em;
    background: color-mix(in srgb, CanvasText 8%, transparent); border-radius: 4px; padding: .12em .35em; }
  pre { background: color-mix(in srgb, CanvasText 7%, transparent); border: 1px solid color-mix(in srgb, CanvasText 14%, transparent);
    border-radius: 10px; padding: 14px 16px; overflow: auto; }
  pre code { background: none; padding: 0; }
  blockquote { margin: 1em 0; padding: .2em 1em; border-left: 3px solid color-mix(in srgb, CanvasText 25%, transparent);
    color: color-mix(in srgb, CanvasText 75%, transparent); }
  a { color: #3b82f6; }
  hr { border: 0; border-top: 1px solid color-mix(in srgb, CanvasText 16%, transparent); margin: 2em 0; }
  table { border-collapse: collapse; } td, th { border: 1px solid color-mix(in srgb, CanvasText 18%, transparent); padding: 6px 10px; }
</style></head><body><main>${out.join('\n')}</main></body></html>`
}

/**
 * Insert a `<base>` so a page's relative assets resolve against the asset route.
 * @param html - page source.
 * @param href - absolute base href ending in `/`.
 * @returns page source with the base element.
 */
function injectBase(html, href) {
  const tag = `<base href="${escapeHtml(href)}">`
  if (/<head(\s[^>]*)?>/i.test(html)) return html.replace(/<head(\s[^>]*)?>/i, match => `${match}\n${tag}`)
  if (/<html(\s[^>]*)?>/i.test(html)) return html.replace(/<html(\s[^>]*)?>/i, match => `${match}\n${tag}`)
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype !== null) return `${doctype[0]}\n${tag}${html.slice(doctype[0].length)}`
  return `${tag}\n${html}`
}

/**
 * Whether a path is inside a root (identity allowed).
 * @param root - absolute root.
 * @param candidate - absolute candidate.
 * @returns containment verdict.
 */
function isInside(root, candidate) {
  return candidate === root || candidate.startsWith(`${root}${sep}`)
}

/**
 * Build the Host half's runtime: routes and the model-facing tool.
 * @param ctx - Host context.
 */
export function apply(ctx, config = {}) {
  const storeFile = storePathOf(ctx)
  if (config?.seed !== false) seedIfMissing(storeFile)
  const proxyPorts = Array.isArray(config?.proxyPorts) && config.proxyPorts.length > 0
    ? config.proxyPorts.filter(port => Number.isInteger(port) && port > 0 && port < 65536)
    : [8765]
  // One token per Host process: the marker header alone is only a weak CSRF
  // guard, so every mutation also has to echo this value.
  const mutationToken = randomBytes(24).toString('base64url')

  /** In-memory change log: what reached the Host and how it ended. */
  const logEntries = []
  const record = entry => {
    logEntries.push({ at: new Date().toISOString(), ...entry })
    if (logEntries.length > 200) logEntries.splice(0, logEntries.length - 200)
  }

  /** Undo records survive a restart; only the newest 20 are kept. */
  const undoFile = `${storeFile}.undo.json`
  let undoStack = []
  const loadUndo = async () => {
    try {
      const parsed = JSON.parse(await readFile(undoFile, 'utf8'))
      if (Array.isArray(parsed?.entries)) undoStack = parsed.entries.slice(0, 20)
    } catch {
      // No undo file yet.
    }
  }
  const saveUndo = async () => {
    try {
      await writeFile(undoFile, `${JSON.stringify({ entries: undoStack.slice(0, 20) }, null, 2)}\n`, 'utf8')
    } catch {
      // Undo persistence is best-effort.
    }
  }
  void loadUndo()

  /**
   * Reject a write made against a stale catalog revision.
   * @param res - response owner.
   * @param store - freshly read catalog (carries `rev`).
   * @param payload - parsed request body.
   * @returns whether the caller may write.
   */
  const fresh = (res, store, payload) => {
    const expected = typeof payload?.rev === 'string' ? payload.rev : ''
    if (expected === '' || expected === store.rev) return true
    record({ conflict: true, expected, current: store.rev })
    sendJson(res, 409, { ok: false, message: '清单已被其他会话修改，请刷新后再试', rev: store.rev })
    return false
  }

  /**
   * Reject a mutation that lacks the same-origin marker or the session token.
   * @param req - incoming request.
   * @param res - response owner.
   * @returns whether the caller may proceed.
   */
  const guardMutation = (req, res) => {
    if (req.headers['x-page-shelf-request'] !== '1') {
      record({ reject: 'missing-marker' })
      sendJson(res, 403, { ok: false, message: '缺少同源请求标记' })
      return false
    }
    if (req.headers['x-page-shelf-token'] !== mutationToken) {
      record({ reject: 'bad-token' })
      sendJson(res, 403, { ok: false, message: '会话令牌无效，请刷新页面' })
      return false
    }
    return true
  }

  /**
   * Serve one page body: redirect for URL pages, file content otherwise.
   * @param res - response owner.
   * @param rawId - page id from the URL.
   * @returns nothing.
   */
  const servePage = async (res, rawId) => {
    const store = await readStore(storeFile)
    const page = store.pages.find(candidate => candidate.id === rawId)
    if (page === undefined) {
      sendErrorPage(res, 404, '页面不存在', '这个页面已从工作台中移除，或工作台记录已变化。')
      return
    }
    if (page.kind === 'url') {
      res.writeHead(302, { location: page.target, 'cache-control': 'no-store' })
      res.end()
      return
    }
    let source
    try {
      source = await readFile(page.target, 'utf8')
    } catch (error) {
      sendErrorPage(res, 404, '页面文件不可读', `${page.target} — ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    const body = page.kind === 'markdown'
      ? renderMarkdownDocument(source)
      : injectBase(source, `${ROUTE_PREFIX}/asset/${encodeURIComponent(page.id)}/`)
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    res.end(body)
  }

  /**
   * Serve one page-relative asset, contained inside the page's own directory.
   * @param res - response owner.
   * @param remainder - `<encoded id>/<relative path>`.
   * @returns nothing.
   */
  const serveAsset = async (res, remainder) => {
    const separator = remainder.indexOf('/')
    if (separator <= 0) {
      sendErrorPage(res, 404, '资源不存在', '缺少页面 id 或资源路径。')
      return
    }
    const id = remainder.slice(0, separator)
    const relativePart = remainder.slice(separator + 1)
    const store = await readStore(storeFile)
    const page = store.pages.find(candidate => candidate.id === id)
    if (page === undefined || page.kind === 'url') {
      sendErrorPage(res, 404, '资源不存在', '这个页面不在工作台中。')
      return
    }
    let root
    try {
      root = await realpath(dirname(page.target))
    } catch {
      sendErrorPage(res, 404, '页面目录不存在', dirname(page.target))
      return
    }
    const candidate = resolve(root, relativePart)
    if (!isInside(root, candidate)) {
      sendErrorPage(res, 403, '拒绝访问', '资源路径超出了页面所在目录。')
      return
    }
    let real
    try {
      real = await realpath(candidate)
    } catch {
      sendErrorPage(res, 404, '资源不存在', relativePart)
      return
    }
    if (!isInside(root, real)) {
      sendErrorPage(res, 403, '拒绝访问', '资源路径超出了页面所在目录。')
      return
    }
    try {
      const info = await stat(real)
      if (!info.isFile()) {
        sendErrorPage(res, 404, '资源不存在', relativePart)
        return
      }
      const body = await readFile(real)
      res.writeHead(200, {
        'content-type': MIME_TYPES[extname(real).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'no-cache',
        'content-length': String(body.length),
        'x-content-type-options': 'nosniff',
      })
      res.end(body)
    } catch (error) {
      sendErrorPage(res, 500, '资源读取失败', error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * Remove one page from the catalog; the file on disk is untouched.
   * @param req - incoming POST.
   * @param res - response owner.
   * @returns nothing.
   */
  const removePage = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const id = typeof payload?.id === 'string' ? payload.id : ''
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    const index = store.pages.findIndex(page => page.id === id)
    if (index === -1) {
      sendJson(res, 404, { ok: false, message: '页面不存在' })
      return
    }
    const removed = store.pages[index]
    const next = store.pages.filter(page => page.id !== id)
    await writeStore(storeFile, { ...store, pages: next })
    const undo = randomUUID()
    undoStack.unshift({ token: undo, page: removed, index })
    undoStack.length = Math.min(undoStack.length, 20)
    await saveUndo()
    sendJson(res, 200, { ok: true, removed: id, undo, pages: next })
  }

  /**
   * Update one page's editable fields (title, group, note).
   * @param req - incoming request carrying `{ id, title?, group?, note? }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const updatePage = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const id = typeof payload?.id === 'string' ? payload.id : ''
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    const existing = store.pages.find(page => page.id === id)
    if (existing === undefined) {
      sendJson(res, 404, { ok: false, message: '页面不存在' })
      return
    }
    const page = {
      ...existing,
      title: typeof payload.title === 'string' && payload.title.trim() !== '' ? payload.title.trim() : existing.title,
      group: typeof payload.group === 'string' && payload.group.trim() !== '' ? payload.group.trim() : existing.group,
      note: typeof payload.note === 'string' ? payload.note.trim() : existing.note,
      icon: typeof payload.icon === 'string' ? payload.icon.trim().slice(0, 16) : existing.icon,
    }
    const next = { ...store, pages: store.pages.map(candidate => candidate.id === page.id ? page : candidate) }
    await writeStore(storeFile, next)
    sendJson(res, 200, { ok: true, page, pages: next.pages })
  }

  /**
   * Move one page one slot up or down within its own group.
   * @param req - incoming request carrying `{ id, direction }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const reorderPage = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const id = typeof payload?.id === 'string' ? payload.id : ''
    const direction = payload?.direction === 'up' ? 'up' : payload?.direction === 'down' ? 'down' : ''
    if (direction === '') {
      sendJson(res, 400, { ok: false, message: 'direction 只能是 up 或 down' })
      return
    }
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    const result = reorderWithinGroup(store.pages, id, direction)
    if (!result.ok) {
      sendJson(res, result.reason === '页面不存在' ? 404 : 400, { ok: false, message: result.reason })
      return
    }
    if (result.moved) await writeStore(storeFile, { ...store, pages: result.pages })
    sendJson(res, 200, { ok: true, moved: result.moved, pages: result.pages })
  }

  /**
   * Move a page in front of another page of the same group (drag and drop).
   * @param req - incoming request carrying `{ id, targetId }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const movePageTo = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const id = typeof payload?.id === 'string' ? payload.id : ''
    const targetId = typeof payload?.targetId === 'string' ? payload.targetId : ''
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    let result = moveBeforeInGroup(store.pages, id, targetId)
    if (!result.ok && result.reason === '不能跨分组拖动') {
      // Dropping onto a page in another folder means "move it into that folder,
      // right before this page" — not an error.
      const target = store.pages.find(page => page.id === targetId)
      const relocated = movePageToFolder(store.pages, id, target.group)
      result = moveBeforeInGroup(relocated.pages, id, targetId)
    }
    if (!result.ok) {
      sendJson(res, result.reason === '页面不存在' ? 404 : 400, { ok: false, message: result.reason })
      return
    }
    if (result.moved) {
      const moved = result.pages.find(page => page.id === id)
      await writeStore(storeFile, { ...store, folders: ensureFolder(store.folders, moved.group), pages: result.pages })
    }
    sendJson(res, 200, { ok: true, moved: result.moved, pages: result.pages })
  }

  /**
   * Serve the packaged emoji list, read once and kept in memory.
   * @param res - response owner.
   * @returns nothing.
   */
  let emojiRows = null
  const serveEmoji = async res => {
    if (emojiRows === null) {
      try {
        emojiRows = JSON.parse(await readFile(new URL('./emoji.json', import.meta.url), 'utf8'))
      } catch {
        emojiRows = []
      }
    }
    sendJson(res, 200, emojiRows)
  }

  /**
   * Set the shelf's own navigation icon.
   * @param req - incoming request carrying `{ icon }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const setShelfIcon = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    const icon = typeof payload?.icon === 'string' ? payload.icon.trim().slice(0, 16) : ''
    await writeStore(storeFile, { ...store, icon })
    sendJson(res, 200, { ok: true, icon })
  }

  /**
   * Add one page from the Web UI.
   * @param req - incoming request carrying `{ target, title?, group?, icon? }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const addPageRoute = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const rawTarget = typeof payload?.target === 'string' ? payload.target.trim() : ''
    if (rawTarget === '') {
      sendJson(res, 400, { ok: false, message: '请填写页面路径或 http(s) 地址' })
      return
    }
    const isUrl = /^https?:\/\//i.test(rawTarget)
    const kind = kindOfTarget(rawTarget)
    if (!isUrl) {
      if (!isAbsolute(rawTarget)) {
        sendJson(res, 400, { ok: false, message: '请填写绝对路径，或 http(s) 地址' })
        return
      }
      if (!existsSync(rawTarget)) {
        sendJson(res, 400, { ok: false, message: `页面文件不存在：${rawTarget}` })
        return
      }
    }
    if (kind === undefined) {
      sendJson(res, 400, { ok: false, message: '只支持 .html / .htm / .md 文件或 http(s) 地址' })
      return
    }
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    if (store.pages.some(page => page.target === rawTarget)) {
      sendJson(res, 409, { ok: false, message: '这个页面已经在工作台里了' })
      return
    }
    const folder = typeof payload?.group === 'string' && payload.group.trim() !== '' ? payload.group.trim() : DEFAULT_FOLDER
    const page = {
      id: randomUUID(),
      title: typeof payload?.title === 'string' && payload.title.trim() !== '' ? payload.title.trim() : basename(rawTarget),
      group: folder,
      kind,
      target: rawTarget,
      note: '',
      icon: typeof payload?.icon === 'string' ? payload.icon.trim().slice(0, 16) : '',
      addedAt: new Date().toISOString(),
    }
    const next = { ...store, folders: ensureFolder(store.folders, folder), pages: [...store.pages, page] }
    await writeStore(storeFile, next)
    sendJson(res, 200, { ok: true, page, folders: next.folders })
  }

  /**
   * Create, delete or reorder folders.
   * @param req - incoming request carrying `{ action, name, direction? }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const folderRoute = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const action = typeof payload?.action === 'string' ? payload.action : ''
    const name = typeof payload?.name === 'string' ? payload.name : ''
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    let next
    if (action === 'create') {
      const result = addFolder(store.folders, name)
      if (!result.ok) {
        sendJson(res, 400, { ok: false, message: result.reason })
        return
      }
      next = { ...store, folders: result.folders }
    } else if (action === 'remove') {
      const result = removeFolder(store.folders, store.pages, name)
      if (!result.ok) {
        sendJson(res, 400, { ok: false, message: result.reason })
        return
      }
      next = { ...store, folders: result.folders, pages: result.pages }
    } else if (action === 'icon') {
      const icon = typeof payload?.icon === 'string' ? payload.icon.trim().slice(0, 16) : ''
      if (!store.folders.some(folder => folder.name === name)) {
        sendJson(res, 404, { ok: false, message: '文件夹不存在' })
        return
      }
      next = { ...store, folders: store.folders.map(folder => (folder.name === name ? { ...folder, icon } : folder)) }
    } else if (action === 'move') {
      const result = reorderFolder(store.folders, name, payload?.direction === 'up' ? 'up' : 'down')
      if (!result.ok) {
        sendJson(res, 400, { ok: false, message: result.reason })
        return
      }
      next = { ...store, folders: result.folders }
    } else {
      sendJson(res, 400, { ok: false, message: 'action 只能是 create / remove / move' })
      return
    }
    await writeStore(storeFile, next)
    sendJson(res, 200, { ok: true, folders: next.folders, pages: next.pages })
  }

  /**
   * Move one page into another folder.
   * @param req - incoming request carrying `{ id, folder }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const moveFolderRoute = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const id = typeof payload?.id === 'string' ? payload.id : ''
    const folder = typeof payload?.folder === 'string' ? payload.folder : ''
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    const result = movePageToFolder(store.pages, id, folder)
    if (!result.ok) {
      sendJson(res, 404, { ok: false, message: result.reason })
      return
    }
    const next = { ...store, folders: ensureFolder(store.folders, folder.trim()), pages: result.pages }
    await writeStore(storeFile, next)
    sendJson(res, 200, { ok: true, pages: next.pages, folders: next.folders })
  }

  /**
   * Restore the most recently removed page.
   * @param req - incoming request carrying `{ token }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const undoRoute = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const token = typeof payload?.token === 'string' ? payload.token : ''
    const at = undoStack.findIndex(entry => entry.token === token)
    if (at === -1) {
      sendJson(res, 404, { ok: false, message: '撤销已过期' })
      return
    }
    const entry = undoStack[at]
    undoStack.splice(at, 1)
    await saveUndo()
    const store = await readStore(storeFile)
    if (!fresh(res, store, payload)) return
    if (store.pages.some(page => page.id === entry.page.id)) {
      sendJson(res, 200, { ok: true, pages: store.pages, folders: store.folders })
      return
    }
    const pages = [...store.pages]
    pages.splice(Math.min(entry.index, pages.length), 0, entry.page)
    const folders = ensureFolder(store.folders, entry.page.group)
    await writeStore(storeFile, { ...store, folders, pages })
    sendJson(res, 200, { ok: true, pages, folders })
  }

  /**
   * Return the recent change log.
   * @param res - response owner.
   * @returns nothing.
   */
  const logRoute = res => {
    sendJson(res, 200, { ok: true, entries: logEntries })
  }

  /**
   * List the rotated catalog backups.
   * @param res - response owner.
   * @returns nothing.
   */
  const backupsRoute = async res => {
    const backups = []
    for (const slot of [1, 2, 3]) {
      try {
        const info = await stat(`${storeFile}.bak${slot}`)
        backups.push({ slot, mtime: info.mtime.toISOString(), size: info.size })
      } catch {
        // Slot not written yet.
      }
    }
    sendJson(res, 200, { ok: true, backups })
  }

  /**
   * Restore the catalog from one rotated backup.
   * @param req - incoming request carrying `{ slot }`.
   * @param res - response owner.
   * @returns nothing.
   */
  const restoreRoute = async (req, res) => {
    if (!guardMutation(req, res)) return
    let payload
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      sendJson(res, 400, { ok: false, message: '请求体不是合法 JSON' })
      return
    }
    const slot = Number(payload?.slot)
    if (![1, 2, 3].includes(slot)) {
      sendJson(res, 400, { ok: false, message: 'slot 只能是 1 / 2 / 3' })
      return
    }
    const current = await readStore(storeFile)
    if (!fresh(res, current, payload)) return
    let parsed
    try {
      parsed = JSON.parse(await readFile(`${storeFile}.bak${slot}`, 'utf8'))
    } catch {
      sendJson(res, 404, { ok: false, message: `备份 bak${slot} 不存在` })
      return
    }
    const restored = normaliseStore(parsed)
    await writeStore(storeFile, restored)
    sendJson(res, 200, { ok: true, folders: restored.folders, pages: restored.pages })
  }

  /**
   * Dispatch the mounted prefix route.
   * @param req - incoming request.
   * @param res - response owner.
   * @returns nothing.
   */
  const handler = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const pathname = decodeURIComponent(url.pathname)
      // The proxy needs the still-encoded path: forwarding a decoded path would
      // turn %20 into a raw space and corrupt the upstream request line.
      const rawPathname = url.pathname
      if (req.method !== 'GET' && req.method !== 'POST') {
        sendJson(res, 405, { ok: false, message: '不支持的请求方法' })
        return
      }
      if (pathname === `${ROUTE_PREFIX}/emoji` && req.method === 'GET') {
        await serveEmoji(res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/log` && req.method === 'GET') {
        logRoute(res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/backups` && req.method === 'GET') {
        await backupsRoute(res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/restore-backup` && req.method === 'POST') {
        await restoreRoute(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/catalog` && req.method === 'GET') {
        const store = await readStore(storeFile)
        sendJson(res, 200, { ok: true, store: storeFile, rev: store.rev, icon: store.icon, folders: store.folders, pages: store.pages, token: mutationToken })
        return
      }
      if (req.method === 'POST') record({ method: 'POST', path: pathname })
      if (pathname === `${ROUTE_PREFIX}/add` && req.method === 'POST') {
        await addPageRoute(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/folder` && req.method === 'POST') {
        await folderRoute(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/move-folder` && req.method === 'POST') {
        await moveFolderRoute(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/undo` && req.method === 'POST') {
        await undoRoute(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/remove` && req.method === 'POST') {
        await removePage(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/update` && req.method === 'POST') {
        await updatePage(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/reorder` && req.method === 'POST') {
        await reorderPage(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/move` && req.method === 'POST') {
        await movePageTo(req, res)
        return
      }
      if (pathname === `${ROUTE_PREFIX}/icon` && req.method === 'POST') {
        await setShelfIcon(req, res)
        return
      }
      if (pathname.startsWith(`${ROUTE_PREFIX}/local/`)) {
        await proxyLoopback(req, res, rawPathname.slice(`${ROUTE_PREFIX}/local/`.length), url.search, proxyPorts)
        return
      }
      if (pathname.startsWith(`${ROUTE_PREFIX}/view/`) && req.method === 'GET') {
        await servePage(res, pathname.slice(`${ROUTE_PREFIX}/view/`.length))
        return
      }
      if (pathname.startsWith(`${ROUTE_PREFIX}/asset/`) && req.method === 'GET') {
        await serveAsset(res, pathname.slice(`${ROUTE_PREFIX}/asset/`.length))
        return
      }
      sendJson(res, 404, { ok: false, message: '未知的工作台接口' })
    } catch (error) {
      try {
        sendJson(res, 500, { ok: false, message: error instanceof Error ? error.message : String(error) })
      } catch {
        // The response may already be committed; nothing else can be reported.
      }
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }), 'custom-pages: routes')

  /**
   * Resolve the calling agent's working directory.
   * @param exec - tool execution context.
   * @returns an absolute directory.
   */
  const workingDirectoryFor = exec => {
    const agent = exec?.agent
    if (agent !== undefined) {
      const directory = ctx.get('workingDirectory')
      if (directory !== undefined) {
        try {
          const resolved = directory.get(agent.session)
          if (typeof resolved === 'string' && resolved !== '') return resolved
        } catch {
          // Fall through to the session header and then the process directory.
        }
      }
      const cwd = agent.session?.header?.cwd
      if (typeof cwd === 'string' && cwd !== '') return cwd
    }
    return process.cwd()
  }

  /**
   * Derive the default group for a target: owning DSH workspace, else a folder/host name.
   * @param target - absolute file path or URL.
   * @returns the group heading.
   */
  const groupFor = target => {
    if (/^https?:\/\//i.test(target)) {
      try {
        return new URL(target).host
      } catch {
        return '链接页面'
      }
    }
    const directory = dirname(target)
    const registry = ctx.get('workspaceRegistry')
    if (registry !== undefined) {
      try {
        const workspaces = registry.list().filter(candidate => typeof candidate?.path === 'string')
          .sort((left, right) => right.path.length - left.path.length)
        const owner = workspaces.find(candidate => isInside(candidate.path, directory) || isInside(candidate.path, target))
        if (owner !== undefined) return owner.title
      } catch {
        // A registry read must never block adding a page.
      }
    }
    return basename(directory) || '页面'
  }

  /**
   * Find one page by id or exact title.
   * @param pages - stored pages.
   * @param key - id or title.
   * @returns the matching page.
   */
  const findPage = (pages, key) => pages.find(page => page.id === key)
    ?? pages.find(page => page.title === key)

  ctx.tools.register({
    name: 'custom_pages',
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render(args, value) {
        const result = value ?? {}
        if (Array.isArray(result.pages)) {
          const foldersLine = Array.isArray(result.folders)
            ? `文件夹：${result.folders.length === 0 ? '（无）' : result.folders.map(folder => (folder.icon ? `${folder.icon}${folder.name}` : folder.name)).join(' / ')}`
            : ''
          if (Array.isArray(result.pages)) {
            if (result.pages.length === 0) return [{ type: 'text', text: `${foldersLine}\n工作台里还没有页面。` }]
            const lines = result.pages.map(page => `- ${page.title} [${page.kind}]（${page.group}）${page.target}`)
            return [{ type: 'text', text: `${foldersLine}\n共 ${result.pages.length} 个页面：\n${lines.join('\n')}` }]
          }
          if (Array.isArray(result.folders)) return [{ type: 'text', text: foldersLine }]
        }
        if (result.ok === false) return [{ type: 'text', text: `工作台操作失败：${result.message ?? '未知原因'}` }]
        if (result.page !== undefined) {
          return [{ type: 'text', text: `已${result.action === 'add' ? '加入' : '更新'}页面「${result.page.title}」：${result.page.target}\n分组：${result.page.group}` }]
        }
        return [{ type: 'text', text: result.message ?? '完成。' }]
      },
    },
    async execute(args, exec) {
      const action = typeof args?.action === 'string' ? args.action : ''
      const store = await readStore(storeFile)
      if (action === 'list') {
        return { ok: true, action, folders: store.folders, pages: store.pages }
      }
      if (action === 'add') {
        const rawTarget = typeof args?.target === 'string' ? args.target.trim() : ''
        const title = typeof args?.title === 'string' ? args.title.trim() : ''
        if (rawTarget === '') throw new Error('add 需要 target：页面文件路径或 http(s) 链接。')
        const isUrl = /^https?:\/\//i.test(rawTarget)
        let target = rawTarget
        let kind = kindOfTarget(rawTarget)
        if (!isUrl) {
          if (!isAbsolute(target)) target = resolve(workingDirectoryFor(exec), target)
          if (!existsSync(target)) throw new Error(`页面文件不存在：${target}`)
          if (kind === undefined) throw new Error('工作台目前支持 .html / .htm / .md 文件，或 http(s) 链接。')
        }
        if (kind === undefined) throw new Error('无法识别页面类型。')
        if (store.pages.some(page => page.target === target)) {
          throw new Error(`这个页面已经在工作台中：${target}`)
        }
        const page = {
          id: randomUUID(),
          title: title === '' ? basename(target) : title,
          group: typeof args?.group === 'string' && args.group.trim() !== '' ? args.group.trim() : groupFor(target),
          kind,
          target,
          note: typeof args?.note === 'string' ? args.note.trim() : '',
          icon: typeof args?.icon === 'string' ? args.icon.trim().slice(0, 16) : '',
          addedAt: new Date().toISOString(),
        }
        const next = { ...store, pages: [...store.pages, page] }
        await writeStore(storeFile, next)
        return { ok: true, action, page }
      }
      if (action === 'remove') {
        const key = typeof args?.id === 'string' ? args.id.trim() : ''
        if (key === '') throw new Error('remove 需要 id（或页面标题）。')
        const page = findPage(store.pages, key)
        if (page === undefined) throw new Error(`工作台中没有这个页面：${key}`)
        const next = { ...store, pages: store.pages.filter(candidate => candidate.id !== page.id) }
        await writeStore(storeFile, next)
        return { ok: true, action, page, message: `已从工作台移除「${page.title}」` }
      }
      if (action === 'update') {
        const key = typeof args?.id === 'string' ? args.id.trim() : ''
        if (key === '') throw new Error('update 需要 id（或页面标题）。')
        const existing = findPage(store.pages, key)
        if (existing === undefined) throw new Error(`工作台中没有这个页面：${key}`)
        const page = {
          ...existing,
          title: typeof args?.title === 'string' && args.title.trim() !== '' ? args.title.trim() : existing.title,
          group: typeof args?.group === 'string' && args.group.trim() !== '' ? args.group.trim() : existing.group,
          note: typeof args?.note === 'string' ? args.note.trim() : existing.note,
          icon: typeof args?.icon === 'string' ? args.icon.trim().slice(0, 16) : existing.icon,
        }
        const next = { ...store, pages: store.pages.map(candidate => candidate.id === page.id ? page : candidate) }
        await writeStore(storeFile, next)
        return { ok: true, action, page }
      }
      if (action === 'folder-create') {
        const name = typeof args?.name === 'string' ? args.name : args?.group
        const result = addFolder(store.folders, name)
        if (!result.ok) throw new Error(result.reason)
        await writeStore(storeFile, { ...store, folders: result.folders })
        return { ok: true, action, folders: result.folders }
      }
      if (action === 'folder-remove') {
        const result = removeFolder(store.folders, store.pages, typeof args?.name === 'string' ? args.name : '')
        if (!result.ok) throw new Error(result.reason)
        await writeStore(storeFile, { ...store, folders: result.folders, pages: result.pages })
        return { ok: true, action, folders: result.folders, pages: result.pages }
      }
      if (action === 'folder-move') {
        const direction = args?.direction === 'up' ? 'up' : 'down'
        const result = reorderFolder(store.folders, typeof args?.name === 'string' ? args.name : '', direction)
        if (!result.ok) throw new Error(result.reason)
        await writeStore(storeFile, { ...store, folders: result.folders })
        return { ok: true, action, folders: result.folders }
      }
      if (action === 'page-move') {
        const key = typeof args?.id === 'string' ? args.id.trim() : ''
        if (key === '') throw new Error('page-move 需要 id（或页面标题）以及 folder。')
        const existing = findPage(store.pages, key)
        if (existing === undefined) throw new Error(`工作台中没有这个页面：${key}`)
        const folder = typeof args?.folder === 'string' ? args.folder.trim() : (typeof args?.group === 'string' ? args.group.trim() : '')
        if (folder === '') throw new Error('page-move 需要 folder。')
        const result = movePageToFolder(store.pages, existing.id, folder)
        if (!result.ok) throw new Error(result.reason)
        const next = { ...store, folders: ensureFolder(store.folders, folder), pages: result.pages }
        await writeStore(storeFile, next)
        return { ok: true, action, page: next.pages.find(candidate => candidate.id === existing.id), folders: next.folders }
      }
      throw new Error(`未知的 action：${action || '(空)'}`)
    },
  })
}
