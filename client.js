/**
 * Workbench — Client half.
 *
 * Three contributions, all through public extension points:
 *   - one global navigation row in `sidebar.panellist`, so the shelf lives in
 *     the left taskbar and folds to an icon with the rest of the rail;
 *   - the "Workbench" page in `main`, a collapsible per-workspace page tree that
 *     folds every group away and filters by title;
 *   - one right-Sidebar tab type, so a page opens as a tab beside the
 *     conversation instead of replacing it.
 *
 * The catalog comes from the Host half's `/custom-pages` routes, so no Host
 * package is imported here; page bodies are rendered in a sandboxed iframe
 * pointed at the Host route, which is the only correct surface for a page the
 * operator authored outside DSH (it brings its own CSS, fonts and scripts).
 */
window.__ModuleLoader__.load({
  id: 'dsh-workbench',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const NS = 'customPages';
    const PANEL_ID = 'pages';
    const TAB_ID = 'dsh-workbench/page';
    const TAB_KIND = 'custom-page';
    const SHELF_TAB_ID = 'dsh-workbench/shelf';
    const SHELF_KIND = 'custom-page-shelf';
    const DEFAULT_FOLDER_NAME = '未分组';
    /** Emoji rows are fetched once from the Host and cached for the session. */
    const EMOJI_CACHE = { rows: null, promise: null };
    function loadEmoji() {
      if (EMOJI_CACHE.rows !== null) return Promise.resolve(EMOJI_CACHE.rows);
      if (EMOJI_CACHE.promise === null) {
        EMOJI_CACHE.promise = fetch(`${ROUTE}/emoji`, { headers: { accept: 'application/json' } })
          .then(response => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
          .then(rows => {
            EMOJI_CACHE.rows = Array.isArray(rows)
              ? rows.map(line => { const at = line.indexOf(' '); return { e: line.slice(0, at), n: line.slice(at + 1) }; })
              : [];
            return EMOJI_CACHE.rows;
          })
          .catch(() => {
            EMOJI_CACHE.promise = null;
            return [];
          });
      }
      return EMOJI_CACHE.promise;
    }

    /** The shelf's own icon, shared by the nav row and the panel header. */
    const SHELF_ICON = { value: '', listeners: new Set() };
    function setShelfIconValue(value) {
      SHELF_ICON.value = value;
      for (const listener of SHELF_ICON.listeners) listener();
    }
    function useShelfIconValue() {
      const [, bump] = useState(0);
      useEffect(() => {
        const listener = () => bump(value => value + 1);
        SHELF_ICON.listeners.add(listener);
        return () => { SHELF_ICON.listeners.delete(listener); };
      }, []);
      return SHELF_ICON.value;
    }
    const ROUTE = '/custom-pages';
    const BINDINGS_KEY = 'dsh.custom-pages.bindings';
    const CATALOG_REFRESH_MS = 15000;

    const en = {
      'panel.label': 'Workbench',
      'panel.heading': 'Workbench',
      'panel.subtitle': 'Pages built in any workspace, kept here and opened as right-side tabs.',
      'panel.filter': 'Filter pages',
      'panel.collapseAll': 'Collapse all',
      'panel.expandAll': 'Expand all',
      'panel.refresh': 'Reload catalog',
      'panel.empty.title': 'No pages yet',
      'panel.empty.body': 'Ask an agent in any workspace to add a page, and it appears here. The tool is called custom_pages.',
      'panel.empty.example': 'Add this page to the pages shelf: /path/to/page.html',
      'panel.empty.store': 'Catalog file',
      'panel.error.title': 'The catalog could not be read',
      'panel.error.retry': 'Retry',
      'panel.loading': 'Loading…',
      'panel.refreshed': 'Catalog refreshed',
      'panel.addPage': '+ Page',
      'panel.addTarget': 'Absolute path or https:// URL',
      'panel.addTitle': 'Title (optional)',
      'panel.addFolder': 'Folder (blank = 未分组)',
      'panel.addSubmit': 'Add',
      'panel.addNeedTarget': 'Enter a path or URL first.',
      'panel.addFailed': 'Adding the page failed.',
      'panel.undo': 'Undo',
      'panel.removedShort': 'Removed “{title}”',
      'panel.folderMenu': 'Folder actions',
      'panel.folderDelete': 'Delete folder (pages move to 未分组)',
      'panel.moveTo': 'Move to {folder}',
      'panel.iconOf': 'Icon for “{folder}”',
      'panel.backupMenu': 'Backups',
      'panel.backups': 'Restore from a backup',
      'panel.noBackups': 'No backups yet',
      'panel.restored': 'Catalog restored',
      'panel.noMatch': 'No page matches “{query}”.',
      'panel.openExternal': 'Open in a new browser tab',
      'panel.remove': 'Remove from the shelf',
      'panel.confirmRemove': 'Remove',
      'panel.cancel': 'Cancel',
      'panel.removed': 'Removed “{title}”. The file itself is untouched.',
      'panel.removeFailed': 'Removing the page failed. Reload and try again.',
      'panel.noSession': 'Open or create a conversation first; a page opens as a tab inside that conversation.',
      'panel.back': 'Back to pages',
      'panel.editNote': 'Edit note',
      'panel.notePlaceholder': 'Note shown under the title — leave empty to hide',
      'panel.noteFailed': 'Saving the note failed. Reload and try again.',
      'panel.noteSave': 'Save',
      'panel.titlePlaceholder': 'Page title',
      'panel.rowMenu': 'More actions',
      'panel.rename': 'Rename',
      'panel.confirmRemoveQ': 'Remove this page?',
      'panel.icon': 'Icon',
      'panel.changeIcon': 'Click to change the icon',
      'panel.changeShelfIcon': 'Click to change the Workbench icon',
      'panel.dragHint': 'Drag to reorder within this group',
      'panel.iconDefault': 'Use the file-type icon',
      'panel.iconSearch': 'Search emoji by name',
      'panel.iconCustom': 'Or paste an emoji, Enter',
      'panel.moveUp': 'Move up',
      'panel.moveDown': 'Move down',
      'panel.reorderFailed': 'Reordering failed. Reload and try again.',
      'panel.editorHint': 'Enter saves. Clear the title to keep the current one.',
      'panel.inlineNote': 'No conversation is mounted in this view, so the page is shown inline below.',
      'panel.footnote': 'Pages open as tabs in the right sidebar. Reloading a tab re-reads the file.',
      'kind.html': 'HTML',
      'kind.markdown': 'Markdown',
      'kind.url': 'Link',
      'tab.label': 'Page',
      'tab.shelf': 'Workbench',
      'tab.reload': 'Reload page',
      'tab.openExternal': 'Open in a new browser tab',
      'tab.missing.title': 'This tab has no page',
      'tab.missing.body': 'Open the shelf and pick a page again; the tab will keep working after a refresh.',
      'tab.missing.action': 'Open the shelf',
    };

    const zh = {
      'panel.label': 'Workbench',
      'panel.heading': 'Workbench',
      'panel.subtitle': '各工作区做好的页面，收在这里，按右侧标签页打开。',
      'panel.filter': '筛选页面',
      'panel.collapseAll': '全部折叠',
      'panel.expandAll': '全部展开',
      'panel.refresh': '刷新目录',
      'panel.empty.title': '还没有页面',
      'panel.empty.body': '在任意工作区对 agent 说一句“把这个页面加入 Workbench”，它就会出现在这里。工具名是 custom_pages。',
      'panel.empty.example': '把这个页面加入 Workbench：/path/to/page.html',
      'panel.empty.store': '目录文件',
      'panel.error.title': '目录读取失败',
      'panel.error.retry': '重试',
      'panel.loading': '读取中…',
      'panel.refreshed': '目录已刷新',
      'panel.addPage': '＋ 页面',
      'panel.addTarget': '绝对路径或 https:// 地址',
      'panel.addTitle': '标题（可留空）',
      'panel.addFolder': '文件夹（留空 = 未分组）',
      'panel.addSubmit': '添加',
      'panel.addNeedTarget': '先填路径或地址。',
      'panel.addFailed': '添加失败。',
      'panel.undo': '撤销',
      'panel.removedShort': '已移除「{title}」',
      'panel.folderMenu': '文件夹操作',
      'panel.folderDelete': '删除文件夹（页面会移到未分组）',
      'panel.moveTo': '移动到「{folder}」',
      'panel.iconOf': '「{folder}」的图标',
      'panel.backupMenu': '备份',
      'panel.backups': '从备份恢复',
      'panel.noBackups': '还没有备份',
      'panel.restored': '已从备份恢复',
      'panel.noMatch': '没有匹配“{query}”的页面。',
      'panel.openExternal': '在浏览器新标签页打开',
      'panel.remove': '从 Workbench 移除',
      'panel.confirmRemove': '确认移除',
      'panel.cancel': '取消',
      'panel.removed': '已移除“{title}”，页面文件本身没有被删除。',
      'panel.removeFailed': '移除失败，请刷新后重试。',
      'panel.noSession': '请先打开或新建一个会话，页面会作为该会话右侧边栏的标签页打开。',
      'panel.back': '返回 Workbench',
      'panel.editNote': '编辑副标题',
      'panel.notePlaceholder': '标题下的一行说明，留空则不显示',
      'panel.noteFailed': '副标题保存失败，请刷新后重试。',
      'panel.noteSave': '保存',
      'panel.titlePlaceholder': '页面标题',
      'panel.rowMenu': '更多操作',
      'panel.rename': '重命名',
      'panel.confirmRemoveQ': '移除这个页面？',
      'panel.icon': '图标',
      'panel.changeIcon': '点击更换图标',
      'panel.changeShelfIcon': '点击更换 Workbench 图标',
      'panel.dragHint': '拖动可在本组内排序',
      'panel.iconDefault': '用回文件类型图标',
      'panel.iconSearch': '按名称搜索 emoji',
      'panel.iconCustom': '或粘贴一个 emoji，回车',
      'panel.moveUp': '上移',
      'panel.moveDown': '下移',
      'panel.reorderFailed': '排序保存失败，请刷新后重试。',
      'panel.editorHint': '回车保存；标题留空则保持原样。',
      'panel.inlineNote': '当前视图没有挂载会话，页面直接在这里内嵌打开。',
      'panel.footnote': '页面在右侧边栏以标签页打开；重新加载标签页会重新读取文件。',
      'kind.html': 'HTML',
      'kind.markdown': 'Markdown',
      'kind.url': '链接',
      'tab.label': '页面',
      'tab.shelf': 'Workbench',
      'tab.reload': '重新加载页面',
      'tab.openExternal': '在浏览器新标签页打开',
      'tab.missing.title': '这个标签页没有绑定页面',
      'tab.missing.body': '打开 Workbench 重新选择一个页面；之后刷新页面也能恢复。',
      'tab.missing.action': '打开 Workbench',
    };

    const CSS = `
.dsh-cpages-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.dsh-cpages-header{display:flex;flex-wrap:wrap;align-items:center;gap:10px 12px;padding:8px 22px 14px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-cpages-heading{display:flex;align-items:center;gap:9px;min-width:0;font-size:16px;font-weight:600;line-height:22px}
.dsh-cpages-head-glyph{display:grid;place-items:center;width:26px;height:26px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}
.dsh-cpages-count{min-width:20px;padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px;text-align:center}
.dsh-cpages-subtitle{flex:0 1 100%;margin:-4px 0 0 35px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px}
.dsh-cpages-spacer{flex:1 1 auto}
.dsh-cpages-search{width:190px;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;font-size:12px;outline:none}
.dsh-cpages-search::placeholder{color:var(--dsw-alias-label-secondary)}
.dsh-cpages-search:focus{border-color:var(--dsw-alias-brand-primary)}
.dsh-cpages-button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.dsh-cpages-button:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-cpages-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-cpages-button[disabled]{opacity:.5;cursor:default}
.dsh-cpages-notice{margin:10px 22px 0;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px}
.dsh-cpages-notice[data-tone="error"]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.dsh-cpages-body{flex:1 1 auto;min-height:0;overflow:auto;padding:10px 12px 32px}
.dsh-cpages-group{margin:2px 0 8px}
.dsh-cpages-group-head{display:flex;align-items:center;gap:8px;width:100%;padding:7px 8px;border:0;border-radius:8px;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:600;letter-spacing:.02em;text-align:left;cursor:pointer}
.dsh-cpages-group-head:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dsh-cpages-group-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsh-cpages-group-count{margin-left:auto;font-weight:500;color:var(--dsw-alias-label-secondary)}
.dsh-cpages-chevron{flex:none;transition:transform .15s ease}
.dsh-cpages-chevron[data-collapsed="true"]{transform:rotate(-90deg)}
.dsh-cpages-row{display:flex;align-items:center;gap:10px;margin:1px 0;padding:7px 9px;border:1px solid transparent;border-radius:9px}
.dsh-cpages-row:hover{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l1)}
.dsh-cpages-row[data-active="true"]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
.dsh-cpages-row[data-drag="true"]{opacity:.45}
.dsh-cpages-row[data-drop="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1)}
.dsh-cpages-row{user-select:none}
.dsh-cpages-shelfpicker{display:flex;flex-direction:column;gap:6px;padding:2px 22px 12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-cpages-addform{display:flex;flex-direction:column;gap:6px;padding:2px 22px 12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-cpages-grouprow{display:flex;align-items:center;gap:2px}
.dsh-cpages-grouprow .dsh-cpages-group-head{flex:1 1 auto;width:auto}
.dsh-cpages-foldermenu{top:26px;right:6px}
.dsh-cpages-undo{display:flex;align-items:center;justify-content:space-between;gap:10px}
.dsh-cpages-shelfpicker .dsh-cpages-emoji{max-height:320px;grid-template-columns:repeat(9,1fr)}
.dsh-cpages-spin{display:inline-flex;animation:dsh-cpages-rotate .8s linear infinite}
@keyframes dsh-cpages-rotate{to{transform:rotate(360deg)}}
.dsh-cpages-grip{display:grid;place-items:center;width:12px;flex:none;color:var(--dsw-alias-label-secondary);opacity:.55;cursor:grab;font-size:13px;line-height:1}
.dsh-cpages-grip:hover{opacity:1}
.dsh-cpages-glyph-btn{padding:0;border:0;cursor:pointer;font:inherit;color:inherit}
.dsh-cpages-glyph-btn:hover{background:var(--dsw-alias-bg-layer-1);outline:1px solid var(--dsw-alias-border-l2)}
.dsh-cpages-open{display:flex;flex:1 1 auto;align-items:center;gap:10px;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dsh-cpages-open:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:7px}
.dsh-cpages-glyph{display:grid;flex:none;place-items:center;width:27px;height:27px;border-radius:7px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dsh-cpages-row[data-active="true"] .dsh-cpages-glyph{color:var(--dsw-alias-brand-primary)}
.dsh-cpages-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-cpages-title{overflow:hidden;font-size:13px;line-height:18px;text-overflow:ellipsis;white-space:nowrap}
.dsh-cpages-sub{overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:15px;text-overflow:ellipsis;white-space:nowrap}
.dsh-cpages-editor{display:flex;flex-direction:column;gap:6px;margin:2px 0 8px 36px}
.dsh-cpages-editor-row{display:flex;gap:6px;align-items:center}
.dsh-cpages-editor-hint{color:var(--dsw-alias-label-secondary);font-size:11px}
.dsh-cpages-icon-button:disabled{opacity:.35;cursor:default}
.dsh-cpages-actions{position:relative}
.dsh-cpages-menu{position:absolute;right:0;top:26px;z-index:30;min-width:200px;padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-2);box-shadow:0 8px 24px rgba(0,0,0,.18);display:flex;flex-direction:column}
.dsh-cpages-menu-item{display:flex;align-items:center;width:100%;padding:6px 9px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-size:12px;line-height:18px;text-align:left;cursor:pointer}
.dsh-cpages-menu-item:hover{background:var(--dsw-alias-bg-layer-1)}
.dsh-cpages-menu-item[data-danger="true"]{color:var(--dsw-alias-state-error-primary)}
.dsh-cpages-menu-item:disabled{opacity:.35;cursor:default}
.dsh-cpages-emoji-glyph{font-size:15px;line-height:1}
.dsh-cpages-emoji{display:grid;grid-template-columns:repeat(8,1fr);gap:1px;padding:4px;max-height:216px;overflow:auto}
.dsh-cpages-emoji-item{padding:2px 0;border:0;border-radius:6px;background:none;font-size:17px;line-height:22px;cursor:pointer}
.dsh-cpages-emoji-item:hover{background:var(--dsw-alias-bg-layer-1)}
.dsh-cpages-menu-label{padding:4px 9px 6px;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:16px}
.dsh-cpages-menu-sep{height:1px;margin:4px 2px;background:var(--dsw-alias-border-l1)}
.dsh-cpages-note-input{width:100%;height:20px;padding:0 6px;border:1px solid var(--dsw-alias-brand-primary);border-radius:6px;background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:11px;line-height:18px;outline:none}
.dsh-cpages-actions{display:flex;flex:none;align-items:center;gap:1px;opacity:0;transition:opacity .12s ease}
.dsh-cpages-row:hover .dsh-cpages-actions,.dsh-cpages-row:focus-within .dsh-cpages-actions{opacity:1}
.dsh-cpages-icon-button{display:grid;place-items:center;width:26px;height:26px;border:0;border-radius:7px;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-cpages-icon-button:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-cpages-icon-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsh-cpages-icon-button[data-danger="true"]:hover{color:var(--dsw-alias-state-error-primary)}
.dsh-cpages-confirm{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--dsw-alias-state-error-primary)}
.dsh-cpages-confirm .dsh-cpages-button{height:24px;font-size:11px}
.dsh-cpages-empty{display:grid;place-items:center;padding:48px 24px}
.dsh-cpages-empty-card{max-width:460px;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.dsh-cpages-empty-icon{display:grid;place-items:center;width:46px;height:46px;border-radius:12px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dsh-cpages-empty-title{font-size:14px;font-weight:600}
.dsh-cpages-empty-body{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-cpages-code{padding:5px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;word-break:break-all}
.dsh-cpages-store{margin-top:6px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;opacity:.8;word-break:break-all}
.dsh-cpages-footnote{padding:0 22px 14px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.dsh-cpages-tab{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base)}
.dsh-cpages-tabbar{display:flex;flex:none;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-cpages-tabname{overflow:hidden;color:var(--dsw-alias-label-primary);font-weight:600;text-overflow:ellipsis;white-space:nowrap}
.dsh-cpages-tabframe{flex:1 1 auto;width:100%;min-height:0;border:0;background:var(--dsw-alias-bg-base)}
.dsh-cpages-previewview .dsh-cpages-header{padding-bottom:10px}
.dsh-cpages-previewview .dsh-cpages-notice{margin:0 12px 8px}
.dsh-cpages-tabtitle{display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden}
.dsh-cpages-tabtitle-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-cpages-tabmissing{display:grid;place-items:center;height:100%;padding:24px}
`;

    const KIND_LABEL_KEYS = { html: 'kind.html', markdown: 'kind.markdown', url: 'kind.url' };

    /** The shelf's own glyph: three stacked pages with a folding chevron. */
    function ShelfGlyph({ size = 18 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true,
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        h('rect', { x: 3.25, y: 2.75, width: 11.5, height: 14.5, rx: 2 }),
        h('path', { d: 'M6.5 6.5h5M6.5 9.5h5M6.5 12.5h3' }),
        h('path', { d: 'M16.5 6.2 18.3 8l-1.8 1.8' }));
    }

    /** Globe glyph for URL pages. */
    function LinkGlyph({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, stroke: 'currentColor', strokeWidth: 1.3 },
        h('circle', { cx: 8, cy: 8, r: 5.6 }),
        h('path', { d: 'M2.4 8h11.2M8 2.4c1.6 1.5 2.5 3.4 2.5 5.6S9.6 12.1 8 13.6C6.4 12.1 5.5 10.2 5.5 8S6.4 3.9 8 2.4Z' }));
    }

    /** Markdown glyph: a document with a hash-fold. */
    function MarkdownGlyph({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M4 1.9h5.2L12.4 5v9.1H4z' }),
        h('path', { d: 'M9.2 1.9V5h3.2' }),
        h('path', { d: 'M6 8.1h4M6 10.6h4' }));
    }

    /** HTML glyph: angle brackets inside a page. */
    function HtmlGlyph({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M6.1 4.6 3.1 8l3 3.4M9.9 4.6l3 3.4-3 3.4' }));
    }

    /** Chevron used by a collapsible group. */
    function ChevronGlyph({ size = 12, collapsed }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': true, className: `dsh-cpages-chevron`, 'data-collapsed': collapsed ? 'true' : 'false' },
        h('path', { d: 'M2.6 4.4 6 7.8l3.4-3.4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    /** Reload glyph. */
    function ReloadGlyph({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M13.2 8a5.2 5.2 0 1 1-1.6-3.7' }),
        h('path', { d: 'M13.4 2.4v3.1h-3.1' }));
    }

    /** External-link glyph. */
    function ExternalGlyph({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M9.4 2.4h4.2v4.2M13.6 2.4 8 8M11.5 9.7v3.1a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1V5.7a1 1 0 0 1 1-1h3.2' }));
    }

    /** Trash glyph. */
    function TrashGlyph({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M2.6 4.4h10.8M6.4 4.4V3a.9.9 0 0 1 .9-.9h1.4a.9.9 0 0 1 .9.9v1.4M12.3 4.4l-.6 8.2a1 1 0 0 1-1 .9H5.3a1 1 0 0 1-1-.9l-.6-8.2' }));
    }

    /** A pencil, for editing the one-line note under a page title. */
    function EditGlyph({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M11.2 2.3a1.5 1.5 0 0 1 2.1 2.1L5.6 12.1l-2.9.8.8-2.9z' }),
        h('path', { d: 'M10.1 3.4l2.5 2.5' }));
    }

    /** Pick the row glyph for a page kind. */
    function KindGlyph({ kind, size }) {
      if (kind === 'url') return h(LinkGlyph, { size });
      if (kind === 'markdown') return h(MarkdownGlyph, { size });
      return h(HtmlGlyph, { size });
    }

    /** Read the durable tab→page bindings. */
    function readBindings() {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(BINDINGS_KEY) || '{}');
        return parsed !== null && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }

    /** Persist the last page a tab showed, so a reloaded tab can restore it. */
    function rememberBinding(tabId, value) {
      try {
        const all = readBindings();
        all[tabId] = value;
        all._last = value;
        window.localStorage.setItem(BINDINGS_KEY, JSON.stringify(all));
      } catch {
        // Storage is best effort; the tab still works from its navigation params.
      }
    }

    /** Absolute URL of one page's view route. */
    function viewUrl(pageId, revision) {
      const suffix = revision === undefined ? '' : `?rev=${encodeURIComponent(String(revision))}`;
      return new URL(`${ROUTE}/view/${encodeURIComponent(pageId)}${suffix}`, window.location.href).href;
    }

    /** Split pages into their stored groups, preserving first-seen order. */
    function groupPages(pages) {
      const byName = new Map();
      for (const page of pages) {
        const name = typeof page.group === 'string' && page.group !== '' ? page.group : '';
        let group = byName.get(name);
        if (group === undefined) {
          group = { name, pages: [] };
          byName.set(name, group);
        }
        group.pages.push(page);
      }
      return [...byName.values()];
    }

    /** The client half of the bundle. */
    return {
      inject: ['slots', 'locale', 'layout', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'custom-pages: dictionaries');
        const t = ctx.locale.bind(NS);
        const translate = (key, values) => {
          let text = t(key);
          if (values !== undefined) {
            for (const [name, value] of Object.entries(values)) text = text.split(`{${name}}`).join(String(value));
          }
          return text;
        };

        ctx.effect(() => {
          const element = document.createElement('style');
          element.dataset.dshCustomPages = 'true';
          element.textContent = CSS;
          document.head.appendChild(element);
          return () => element.remove();
        }, 'custom-pages: styles');

        /** Re-render the caller when the active locale changes. */
        const useLocaleTick = () => {
          const [, force] = useState(0);
          useEffect(() => ctx.locale.subscribe(() => force(value => value + 1)), []);
        };

        /** Read the Host catalog, refreshed on focus and on a slow timer so a page added elsewhere appears. */
        const useCatalog = () => {
          const [snapshot, setSnapshot] = useState({ status: 'loading', pages: [], folders: [], token: '', rev: '', store: null, error: null });
          const load = useCallback(async () => {
            try {
              const response = await fetch(`${ROUTE}/catalog`, { headers: { accept: 'application/json' }, cache: 'no-store' });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              const payload = await response.json();
              setShelfIconValue(typeof payload.icon === 'string' ? payload.icon : '');
              setSnapshot({
                status: 'ready',
                pages: Array.isArray(payload && payload.pages) ? payload.pages : [],
                folders: Array.isArray(payload && payload.folders) ? payload.folders : [],
                token: payload && typeof payload.token === 'string' ? payload.token : '',
                rev: payload && typeof payload.rev === 'string' ? payload.rev : '',
                store: payload && typeof payload.store === 'string' ? payload.store : null,
                error: null,
              });
              return { ok: true };
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              setSnapshot(current => ({
                status: 'error',
                pages: current.pages,
                folders: current.folders,
                token: current.token,
                rev: current.rev,
                store: current.store,
                error: message,
              }));
              return { ok: false, message };
            }
          }, []);
          useEffect(() => {
            load();
            const refresh = () => { if (document.visibilityState === 'visible') load(); };
            const timer = window.setInterval(refresh, CATALOG_REFRESH_MS);
            window.addEventListener('focus', refresh);
            document.addEventListener('visibilitychange', refresh);
            return () => {
              window.clearInterval(timer);
              window.removeEventListener('focus', refresh);
              document.removeEventListener('visibilitychange', refresh);
            };
          }, [load]);
          return { ...snapshot, reload: load };
        };

        /** Searchable emoji grid shared by the page-icon and Workbench-icon pickers. */
        function EmojiPicker({ rows: allRows, query, setQuery, onPick, onReset }) {
          const needle = query.trim().toLowerCase();
          const rows = needle === '' ? allRows : allRows.filter(row => row.n.includes(needle) || row.e === query.trim());
          return [
            h('input', {
              key: 'query',
              className: 'dsh-cpages-note-input',
              autoFocus: true,
              value: query,
              placeholder: translate('panel.iconSearch'),
              onChange: event => setQuery(event.currentTarget.value),
            }),
            h('div', { key: 'grid', className: 'dsh-cpages-emoji' }, rows.map(row => h('button', {
              type: 'button',
              key: row.e,
              className: 'dsh-cpages-emoji-item',
              title: row.n,
              onClick: () => onPick(row.e),
            }, row.e))),
            onReset === undefined ? null : h('button', {
              key: 'reset',
              type: 'button',
              className: 'dsh-cpages-menu-item',
              onClick: () => onReset(),
            }, translate('panel.iconDefault')),
            h('input', {
              key: 'custom',
              className: 'dsh-cpages-note-input',
              maxLength: 16,
              placeholder: translate('panel.iconCustom'),
              onKeyDown: event => { if (event.key === 'Enter') onPick(event.currentTarget.value.trim()); },
            }),
          ];
        }

        /** The shelved page tree shown in the left navigation's "Workbench" panel. */
        function PageShelf() {
          useLocaleTick();
          const { status, pages, folders, token, rev, store, error, reload } = useCatalog();
          const shelfIcon = useShelfIconValue();
          const [emojiRows, setEmojiRows] = useState(EMOJI_CACHE.rows || []);
          useEffect(() => {
            let alive = true;
            loadEmoji().then(rows => { if (alive) setEmojiRows(rows); });
            return () => { alive = false; };
          }, []);
          const [query, setQuery] = useState('');
          const [collapsed, setCollapsed] = useState([]);
          const [activeId, setActiveId] = useState(null);
          const [confirmId, setConfirmId] = useState(null);
          const [notice, setNotice] = useState(null);
          const [inline, setInline] = useState(null);
          const [editing, setEditing] = useState(null);
          const [draftTitle, setDraftTitle] = useState('');
          const [menuFor, setMenuFor] = useState(null);
          const [iconFor, setIconFor] = useState(null);
          const [dragging, setDragging] = useState(null);
          const [busy, setBusy] = useState(false);
          const [undo, setUndo] = useState(null);
          const [addOpen, setAddOpen] = useState(false);
          const [addTarget, setAddTarget] = useState('');
          const [addTitle, setAddTitle] = useState('');
          const [addFolder, setAddFolder] = useState('');
          const [addBusy, setAddBusy] = useState(false);
          const [folderMenu, setFolderMenu] = useState(null);
          const [folderIconFor, setFolderIconFor] = useState(null);
          const [folderQuery, setFolderQuery] = useState('');
          const [dropFolder, setDropFolder] = useState(null);
          const [backupMenu, setBackupMenu] = useState(false);
          const [backups, setBackups] = useState([]);
          useEffect(() => {
            if (undo === null) return undefined;
            const timer = window.setTimeout(() => setUndo(null), 8000);
            return () => window.clearTimeout(timer);
          }, [undo]);
          const [shelfPicker, setShelfPicker] = useState(false);
          const [shelfQuery, setShelfQuery] = useState('');
          const flashTimer = useRef(null);
          const [dropTargetId, setDropTargetId] = useState(null);
          const [emojiQuery, setEmojiQuery] = useState('');
          const menuRef = useRef(null);
          const mutate = async (path, body) => {
            const response = await fetch(`${ROUTE}${path}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-page-shelf-request': '1', 'x-page-shelf-token': token },
              body: JSON.stringify({ ...(body === undefined ? {} : body), rev }),
            });
            if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 140)}`);
            return response;
          };

          useEffect(() => {
            if (!backupMenu) return undefined;
            const onDown = event => {
              if (!(event.target instanceof Element)) return;
              if (event.target.closest('.dsh-cpages-menu-toggle') !== null) return;
              setBackupMenu(false);
            };
            document.addEventListener('mousedown', onDown, true);
            return () => document.removeEventListener('mousedown', onDown, true);
          }, [backupMenu]);

          useEffect(() => {
            if (folderMenu === null) return undefined;
            const onDown = event => {
              if (!(event.target instanceof Element)) return;
              if (event.target.closest('.dsh-cpages-grouprow') !== null) return;
              setFolderMenu(null);
            };
            document.addEventListener('mousedown', onDown, true);
            return () => document.removeEventListener('mousedown', onDown, true);
          }, [folderMenu]);

          useEffect(() => {
            if (menuFor === null) return undefined;
            const onDown = event => {
              if (menuRef.current !== null && menuRef.current.contains(event.target)) return;
              if (event.target instanceof Element && event.target.closest('.dsh-cpages-menu-toggle') !== null) return;
              setMenuFor(null);
              setConfirmId(null);
              setIconFor(null);
            };
            document.addEventListener('mousedown', onDown, true);
            return () => document.removeEventListener('mousedown', onDown, true);
          }, [menuFor]);
          const [inlineRevision, setInlineRevision] = useState(0);
          const searchRef = useRef(null);

          const filtered = useMemo(() => {
            const needle = query.trim().toLowerCase();
            if (needle === '') return pages;
            return pages.filter(page => [page.title, page.group, page.target, page.note]
              .some(value => typeof value === 'string' && value.toLowerCase().includes(needle)));
          }, [pages, query]);
          const groups = useMemo(() => {
            const order = [];
            const byName = new Map();
            for (const folder of folders) {
              if (byName.has(folder.name)) continue;
              byName.set(folder.name, []);
              order.push(folder.name);
            }
            for (const page of filtered) {
              if (!byName.has(page.group)) {
                byName.set(page.group, []);
                order.push(page.group);
              }
              byName.get(page.group).push(page);
            }
            return order.map(name => ({ name, pages: byName.get(name) }))
              .filter(group => query.trim() === '' || group.pages.length > 0);
          }, [folders, filtered, query]);
          const folderIcons = useMemo(() => new Map(folders.map(folder => [folder.name, folder.icon || ''])), [folders]);
          const collapsedSet = useMemo(() => new Set(collapsed), [collapsed]);
          const allCollapsed = groups.length > 0 && groups.every(group => collapsedSet.has(group.name));

          const toggleGroup = name => setCollapsed(list => list.includes(name) ? list.filter(item => item !== name) : [...list, name]);
          const toggleAll = () => setCollapsed(allCollapsed ? [] : groups.map(group => group.name));

          const saveShelfIcon = async icon => {
            try {
              const response = await fetch(`${ROUTE}/icon`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-page-shelf-request': '1', 'x-page-shelf-token': token },
                body: JSON.stringify({ icon }),
              });
              if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 120)}`);
              setShelfIconValue(icon);
              setShelfPicker(false);
              setShelfQuery('');
              setNotice(null);
            } catch (error) {
              setNotice(`${translate('panel.noteFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const doRefresh = async () => {
            setBusy(true);
            setNotice(null);
            try {
              const result = await reload();
              setNotice(result && result.ok === false
                ? `${translate('panel.error.title')}: ${result.message}`
                : translate('panel.refreshed'));
            } finally {
              setBusy(false);
              if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
              flashTimer.current = window.setTimeout(() => setNotice(null), 1600);
            }
          };

          const openPage = page => {
            setNotice(null);
            try {
              ctx.sidebarRight.openTab(TAB_KIND, {
                params: { id: page.id, title: page.title, kind: page.kind, target: page.target, group: page.group },
              });
              setActiveId(page.id);
            } catch {
              // No session surface is mounted while the shelf itself owns the
              // main panel, so a right-sidebar tab has nowhere to open. Show the
              // page inline instead of dead-ending on a hint message.
              setInline(page);
              setActiveId(page.id);
            }
          };

          const saveEdits = async page => {
            try {
              const response = await fetch(`${ROUTE}/update`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-page-shelf-request': '1', 'x-page-shelf-token': token },
                body: JSON.stringify({ id: page.id, title: draftTitle }),
              });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              setEditing(null);
              setNotice(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.noteFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const saveIcon = async (page, icon) => {
            try {
              const response = await fetch(`${ROUTE}/update`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-page-shelf-request': '1', 'x-page-shelf-token': token },
                body: JSON.stringify({ id: page.id, icon }),
              });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              setIconFor(null);
              setMenuFor(null);
              setNotice(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.noteFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const startDrag = (event, page) => {
            if (event.button !== 0) return;
            event.preventDefault();
            const row = event.currentTarget.closest('[data-page-id]');
            if (row === null) return;
            const rect = row.getBoundingClientRect();
            const ghost = row.cloneNode(true);
            ghost.removeAttribute('data-page-id');
            ghost.removeAttribute('data-active');
            ghost.removeAttribute('data-drag');
            ghost.removeAttribute('data-drop');
            ghost.style.cssText = `position:fixed;left:0;top:0;width:${rect.width}px;margin:0;pointer-events:none;z-index:9999;opacity:.94;box-shadow:0 12px 32px rgba(0,0,0,.28);border-radius:9px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);transform:translate3d(${rect.left}px,${rect.top}px,0)`;
            document.body.appendChild(ghost);
            const grabX = event.clientX - rect.left;
            const grabY = event.clientY - rect.top;
            const startX = event.clientX;
            const startY = event.clientY;
            let moved = false;
            const rowAt = (x, y) => {
              const element = document.elementFromPoint(x, y);
              const hit = element === null ? null : element.closest('[data-page-id]');
              return hit === null || hit === undefined ? null : hit.getAttribute('data-page-id');
            };
            const folderAt = (x, y) => {
              const element = document.elementFromPoint(x, y);
              const hit = element === null ? null : element.closest('[data-folder-name]');
              const name = hit === null || hit === undefined ? null : hit.getAttribute('data-folder-name');
              return name !== null && name !== page.group ? name : null;
            };
            let overFolder = null;
            const onMove = moveEvent => {
              ghost.style.transform = `translate3d(${moveEvent.clientX - grabX}px,${moveEvent.clientY - grabY}px,0)`;
              if (!moved && Math.abs(moveEvent.clientY - startY) < 4 && Math.abs(moveEvent.clientX - startX) < 4) return;
              moved = true;
              setDragging(page.id);
              // The ghost sits under the pointer; hide it while hit-testing.
              ghost.style.visibility = 'hidden';
              overFolder = folderAt(moveEvent.clientX, moveEvent.clientY);
              const over = overFolder === null ? rowAt(moveEvent.clientX, moveEvent.clientY) : null;
              ghost.style.visibility = '';
              setDropFolder(overFolder);
              setDropTargetId(over !== null && over !== page.id ? over : null);
            };
            const finish = upEvent => {
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', finish);
              window.removeEventListener('pointercancel', finish);
              ghost.remove();
              setDragging(null);
              setDropTargetId(null);
              setDropFolder(null);
              if (!moved) return;
              if (overFolder !== null) {
                moveToFolder(page, overFolder);
                return;
              }
              const over = rowAt(upEvent.clientX, upEvent.clientY);
              if (over === null || over === page.id) return;
              const targetPage = pages.find(candidate => candidate.id === over);
              if (targetPage !== undefined && targetPage.group !== page.group) moveToFolder(page, targetPage.group);
              else moveBefore(page.id, over);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', finish);
            window.addEventListener('pointercancel', finish);
          };

          const moveBefore = async (fromId, targetId) => {
            try {
              const response = await fetch(`${ROUTE}/move`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-page-shelf-request': '1', 'x-page-shelf-token': token },
                body: JSON.stringify({ id: fromId, targetId }),
              });
              if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 120)}`);
              setNotice(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.reorderFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const movePage = async (page, direction) => {
            try {
              const response = await fetch(`${ROUTE}/reorder`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-page-shelf-request': '1', 'x-page-shelf-token': token },
                body: JSON.stringify({ id: page.id, direction }),
              });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              setNotice(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.reorderFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const removePage = async page => {
            try {
              const response = await fetch(`${ROUTE}/remove`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-page-shelf-request': '1', 'x-page-shelf-token': token },
                body: JSON.stringify({ id: page.id }),
              });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              const payload = await response.json().catch(() => ({}));
              setConfirmId(null);
              if (activeId === page.id) setActiveId(null);
              setNotice(null);
              if (typeof payload.undo === 'string') setUndo({ token: payload.undo, title: page.title });
              await reload();
            } catch {
              setNotice(translate('panel.removeFailed'));
            }
          };

          const openExternal = page => {
            window.open(viewUrl(page.id), '_blank', 'noopener,noreferrer');
          };

          const openBackups = async () => {
            if (backupMenu) {
              setBackupMenu(false);
              return;
            }
            try {
              const response = await fetch(`${ROUTE}/backups`, { headers: { accept: 'application/json' }, cache: 'no-store' });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              const payload = await response.json();
              setBackups(Array.isArray(payload.backups) ? payload.backups : []);
              setBackupMenu(true);
            } catch (error) {
              setNotice(`${translate('panel.noteFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const restoreBackup = async slot => {
            try {
              await mutate('/restore-backup', { slot });
              setBackupMenu(false);
              setNotice(translate('panel.restored'));
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.noteFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const submitAdd = async () => {
            const target = addTarget.trim();
            if (target === '') {
              setNotice(translate('panel.addNeedTarget'));
              return;
            }
            setAddBusy(true);
            try {
              await mutate('/add', { target, title: addTitle.trim(), group: addFolder.trim() === '' ? DEFAULT_FOLDER_NAME : addFolder.trim() });
              setAddOpen(false);
              setAddTarget('');
              setAddTitle('');
              setAddFolder('');
              setNotice(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.addFailed')} ${error instanceof Error ? error.message : String(error)}`);
            } finally {
              setAddBusy(false);
            }
          };

          const undoRemove = async () => {
            if (undo === null) return;
            try {
              await mutate('/undo', { token: undo.token });
              setUndo(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.noteFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const folderAction = async (name, action, direction) => {
            try {
              await mutate('/folder', { action, name, direction });
              setFolderMenu(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.reorderFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const saveFolderIcon = async icon => {
            try {
              await mutate('/folder', { action: 'icon', name: folderIconFor, icon });
              setFolderIconFor(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.noteFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const moveToFolder = async (page, folder) => {
            try {
              await mutate('/move-folder', { id: page.id, folder });
              setMenuFor(null);
              await reload();
            } catch (error) {
              setNotice(`${translate('panel.reorderFailed')} ${error instanceof Error ? error.message : String(error)}`);
            }
          };

          const header = h('header', { className: 'dsh-cpages-header' },
            h('div', { className: 'dsh-cpages-heading' },
              h('button', {
                type: 'button',
                className: 'dsh-cpages-head-glyph dsh-cpages-glyph-btn',
                title: translate('panel.changeShelfIcon'),
                onClick: () => { setShelfQuery(''); setShelfPicker(value => !value); },
              }, shelfIcon !== '' ? h('span', { className: 'dsh-cpages-emoji-glyph' }, shelfIcon) : h(ShelfGlyph, { size: 16 })),
              h('span', null, translate('panel.heading')),
              h('span', { className: 'dsh-cpages-count' }, String(pages.length))),
            h('span', { className: 'dsh-cpages-spacer' }),
            h('button', {
              type: 'button',
              className: 'dsh-cpages-button',
              title: translate('panel.addPage'),
              onClick: () => setAddOpen(value => !value),
            }, translate('panel.addPage')),
            h('input', {
              ref: searchRef,
              className: 'dsh-cpages-search',
              type: 'search',
              value: query,
              placeholder: translate('panel.filter'),
              'aria-label': translate('panel.filter'),
              onChange: event => setQuery(event.currentTarget.value),
            }),
            h('button', {
              type: 'button',
              className: 'dsh-cpages-button',
              disabled: groups.length === 0,
              onClick: toggleAll,
            }, h(ChevronGlyph, { size: 12, collapsed: allCollapsed }),
              allCollapsed ? translate('panel.expandAll') : translate('panel.collapseAll')),
            h('button', {
              type: 'button',
              className: 'dsh-cpages-button',
              onClick: () => { doRefresh(); },
              title: translate('panel.refresh'),
              disabled: busy,
            }, h('span', { className: busy ? 'dsh-cpages-spin' : '' }, h(ReloadGlyph, { size: 13 })), translate('panel.refresh')),
            h('button', {
              type: 'button',
              className: 'dsh-cpages-icon-button dsh-cpages-menu-toggle',
              title: translate('panel.backupMenu'),
              onClick: () => { openBackups(); },
            }, '\u22ef'),
            );

          let body;
          if (status === 'loading' && pages.length === 0) {
            body = h('div', { className: 'dsh-cpages-empty' }, h('div', { className: 'dsh-cpages-empty-card' },
              h('p', { className: 'dsh-cpages-empty-body' }, translate('panel.loading'))));
          } else if (status === 'error' && pages.length === 0) {
            body = h('div', { className: 'dsh-cpages-empty' }, h('div', { className: 'dsh-cpages-empty-card' },
              h('div', { className: 'dsh-cpages-empty-title' }, translate('panel.error.title')),
              h('p', { className: 'dsh-cpages-empty-body' }, error || ''),
              h('button', { type: 'button', className: 'dsh-cpages-button', onClick: () => { reload(); } }, translate('panel.error.retry'))));
          } else if (pages.length === 0) {
            body = h('div', { className: 'dsh-cpages-empty' }, h('div', { className: 'dsh-cpages-empty-card' },
              h('div', { className: 'dsh-cpages-empty-icon' }, h(ShelfGlyph, { size: 22 })),
              h('div', { className: 'dsh-cpages-empty-title' }, translate('panel.empty.title')),
              h('p', { className: 'dsh-cpages-empty-body' }, translate('panel.empty.body')),
              h('code', { className: 'dsh-cpages-code' }, 'custom_pages'),
              h('code', { className: 'dsh-cpages-code' }, translate('panel.empty.example')),
              store !== null ? h('div', { className: 'dsh-cpages-store' }, `${translate('panel.empty.store')}: ${store}`) : null));
          } else if (groups.length === 0) {
            body = h('div', { className: 'dsh-cpages-empty' }, h('div', { className: 'dsh-cpages-empty-card' },
              h('p', { className: 'dsh-cpages-empty-body' }, translate('panel.noMatch', { query: query.trim() }))));
          } else {
            body = h('div', { className: 'dsh-cpages-body' }, groups.map(group => {
              const isCollapsed = collapsedSet.has(group.name);
              return h('section', { className: 'dsh-cpages-group', key: group.name },
                h('div', { className: 'dsh-cpages-grouprow', 'data-folder-name': group.name, 'data-drop': dropFolder === group.name ? 'true' : 'false' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-cpages-group-head',
                    'aria-expanded': !isCollapsed,
                    onClick: () => toggleGroup(group.name),
                  },
                    h(ChevronGlyph, { size: 12, collapsed: isCollapsed }),
                    folderIcons.get(group.name) ? h('span', { className: 'dsh-cpages-emoji-glyph' }, folderIcons.get(group.name)) : null,
                    h('span', null, group.name === '' ? translate('panel.heading') : group.name),
                    h('span', { className: 'dsh-cpages-group-count' }, String(group.pages.length))),
                  h('button', {
                    type: 'button',
                    className: 'dsh-cpages-icon-button',
                    title: translate('panel.folderMenu'),
                    onClick: () => setFolderMenu(folderMenu === group.name ? null : group.name),
                  }, '\u22ef'),
                  folderMenu === group.name ? h('div', { className: 'dsh-cpages-menu dsh-cpages-foldermenu' },
                    h('button', { type: 'button', className: 'dsh-cpages-menu-item', onClick: () => folderAction(group.name, 'move', 'up') }, translate('panel.moveUp')),
                    h('button', { type: 'button', className: 'dsh-cpages-menu-item', onClick: () => folderAction(group.name, 'move', 'down') }, translate('panel.moveDown')),
                    h('button', { type: 'button', className: 'dsh-cpages-menu-item', onClick: () => { setFolderQuery(''); setFolderIconFor(group.name); setFolderMenu(null); } }, translate('panel.icon')),
                    h('div', { className: 'dsh-cpages-menu-sep' }),
                    h('button', { type: 'button', className: 'dsh-cpages-menu-item', 'data-danger': 'true', disabled: group.name === '未分组', onClick: () => folderAction(group.name, 'remove') }, translate('panel.folderDelete'))) : null),
                isCollapsed ? null : group.pages.map(page => {
                  const confirming = confirmId === page.id;
                  return h(React.Fragment, { key: page.id },
                    h('div', {
                      className: 'dsh-cpages-row',
                      'data-page-id': page.id,
                      'data-active': activeId === page.id ? 'true' : 'false',
                      'data-drag': dragging === page.id ? 'true' : 'false',
                      'data-drop': dropTargetId === page.id ? 'true' : 'false',
                    },
                    h('span', {
                      className: 'dsh-cpages-grip',
                      title: translate('panel.dragHint'),
                      'aria-hidden': true,
                      onPointerDown: event => startDrag(event, page),
                    }, '\u28ff'),
                    h('span', {
                      role: 'button',
                      tabIndex: 0,
                      className: 'dsh-cpages-glyph dsh-cpages-glyph-btn',
                      title: translate('panel.changeIcon'),
                      onClick: event => {
                        event.preventDefault();
                        event.stopPropagation();
                        setEmojiQuery('');
                        setMenuFor(page.id);
                        setConfirmId(null);
                        setIconFor(iconFor === page.id ? null : page.id);
                      },
                      onKeyDown: event => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        event.stopPropagation();
                        setEmojiQuery('');
                        setMenuFor(page.id);
                        setIconFor(iconFor === page.id ? null : page.id);
                      },
                    },
                      page.icon
                        ? h('span', { className: 'dsh-cpages-emoji-glyph' }, String(page.icon))
                        : h(KindGlyph, { kind: page.kind, size: 15 })),
                    h('button', {
                      type: 'button',
                      className: 'dsh-cpages-open',
                      title: [page.title, typeof page.target === 'string' ? page.target : ''].filter(Boolean).join('\n'),
                      onClick: () => openPage(page),
                    },
                      h('span', { className: 'dsh-cpages-text' },
                        h('span', { className: 'dsh-cpages-title' }, String(page.title || page.target || '')))),
                    h('span', { className: 'dsh-cpages-actions' },
                      h('button', {
                        type: 'button',
                        className: 'dsh-cpages-icon-button dsh-cpages-menu-toggle',
                        title: translate('panel.rowMenu'),
                        'aria-label': translate('panel.rowMenu'),
                        'aria-expanded': menuFor === page.id,
                        onClick: event => {
                          event.stopPropagation();
                          setConfirmId(null);
                          setMenuFor(menuFor === page.id ? null : page.id);
                        },
                      }, '\u22ef'),
                      menuFor === page.id ? h('div', {
                        className: 'dsh-cpages-menu',
                        ref: menuRef,
                        onClick: event => event.stopPropagation(),
                      }, iconFor === page.id
                        ? h(EmojiPicker, {
                          key: 'picker',
                          rows: emojiRows,
                          query: emojiQuery,
                          setQuery: setEmojiQuery,
                          onPick: emoji => saveIcon(page, emoji),
                          onReset: () => saveIcon(page, ''),
                        })
                        : confirmId === page.id
                        ? [
                          h('div', { className: 'dsh-cpages-menu-label', key: 'q' }, translate('panel.confirmRemoveQ')),
                          h('button', { type: 'button', key: 'ok', className: 'dsh-cpages-menu-item', 'data-danger': 'true', onClick: () => { removePage(page); setMenuFor(null); } }, translate('panel.confirmRemove')),
                          h('button', { type: 'button', key: 'no', className: 'dsh-cpages-menu-item', onClick: () => setConfirmId(null) }, translate('panel.cancel')),
                        ]
                        : [
                          h('button', { type: 'button', key: 'up', className: 'dsh-cpages-menu-item', disabled: group.pages.indexOf(page) === 0, onClick: () => { movePage(page, 'up'); setMenuFor(null); } }, translate('panel.moveUp')),
                          h('button', { type: 'button', key: 'down', className: 'dsh-cpages-menu-item', disabled: group.pages.indexOf(page) === group.pages.length - 1, onClick: () => { movePage(page, 'down'); setMenuFor(null); } }, translate('panel.moveDown')),
                          h('button', { type: 'button', key: 'rename', className: 'dsh-cpages-menu-item', onClick: () => { setEditing(page.id); setDraftTitle(typeof page.title === 'string' ? page.title : ''); setMenuFor(null); } }, translate('panel.rename')),
                          h('button', { type: 'button', key: 'icon', className: 'dsh-cpages-menu-item', onClick: () => { setEmojiQuery(''); setIconFor(page.id); } }, translate('panel.icon')),
                          h('button', { type: 'button', key: 'open', className: 'dsh-cpages-menu-item', onClick: () => { openExternal(page); setMenuFor(null); } }, translate('panel.openExternal')),
                          ...folders.filter(folder => folder.name !== page.group).map(folder => h('button', {
                            type: 'button',
                            key: `folder-${folder.name}`,
                            className: 'dsh-cpages-menu-item',
                            onClick: () => moveToFolder(page, folder.name),
                          }, translate('panel.moveTo', { folder: folder.name }))),
                          h('div', { key: 'sep', className: 'dsh-cpages-menu-sep' }),
                          h('button', { type: 'button', key: 'del', className: 'dsh-cpages-menu-item', 'data-danger': 'true', onClick: () => setConfirmId(page.id) }, translate('panel.remove')),
                        ]) : null,
                    )),
                    editing === page.id ? h('div', { className: 'dsh-cpages-editor' },
                      h('input', {
                        className: 'dsh-cpages-note-input',
                        value: draftTitle,
                        autoFocus: true,
                        placeholder: translate('panel.titlePlaceholder'),
                        onChange: event => setDraftTitle(event.currentTarget.value),
                        onKeyDown: event => {
                          if (event.key === 'Enter') { event.preventDefault(); saveEdits(page); }
                          else if (event.key === 'Escape') { event.preventDefault(); setEditing(null); }
                        },
                      }),
                      h('div', { className: 'dsh-cpages-editor-row' },
                        h('button', { type: 'button', className: 'dsh-cpages-button', onClick: () => saveEdits(page) }, translate('panel.noteSave')),
                        h('button', { type: 'button', className: 'dsh-cpages-button', onClick: () => setEditing(null) }, translate('panel.cancel')),
                        h('span', { className: 'dsh-cpages-editor-hint' }, translate('panel.editorHint')))) : null);
                }));
            }));
          }

          if (inline !== null) {
            const source = viewUrl(inline.id, `inline-${inlineRevision}`);
            const sandbox = inline.kind === 'url'
              ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads'
              : 'allow-scripts allow-forms allow-popups allow-modals allow-downloads';
            return h('div', { className: 'dsh-cpages-root dsh-cpages-previewview', 'aria-label': translate('panel.heading') },
              h('header', { className: 'dsh-cpages-header' },
                h('button', {
                  type: 'button',
                  className: 'dsh-cpages-button',
                  onClick: () => { setInline(null); setNotice(null); },
                }, h(ChevronGlyph, { size: 12, collapsed: true }), translate('panel.back')),
                h('span', { className: 'dsh-cpages-heading' },
                  h(KindGlyph, { kind: inline.kind, size: 16 }),
                  h('span', null, String(inline.title || inline.target || ''))),
                h('span', { className: 'dsh-cpages-spacer' }),
                h('button', {
                  type: 'button',
                  className: 'dsh-cpages-button',
                  onClick: () => setInlineRevision(value => value + 1),
                }, h(ReloadGlyph, { size: 13 }), translate('tab.reload')),
                h('button', {
                  type: 'button',
                  className: 'dsh-cpages-button',
                  onClick: () => { window.open(source, '_blank', 'noopener,noreferrer'); },
                }, h(ExternalGlyph, { size: 13 }), translate('tab.openExternal'))),
              h('div', { className: 'dsh-cpages-notice' }, translate('panel.inlineNote')),
              h('iframe', {
                className: 'dsh-cpages-tabframe',
                src: source,
                title: String(inline.title || ''),
                sandbox,
                referrerPolicy: 'no-referrer',
              }));
          }

          return h('div', { className: 'dsh-cpages-root', 'aria-label': translate('panel.heading') },
            header,
            backupMenu ? h('div', { className: 'dsh-cpages-shelfpicker' },
              h('div', { className: 'dsh-cpages-menu-label' }, translate('panel.backups')),
              backups.length === 0
                ? h('div', { className: 'dsh-cpages-sub' }, translate('panel.noBackups'))
                : backups.map(entry => h('button', {
                  key: entry.slot,
                  type: 'button',
                  className: 'dsh-cpages-menu-item',
                  onClick: () => restoreBackup(entry.slot),
                }, `bak${entry.slot} · ${new Date(entry.mtime).toLocaleString()}`))) : null,
            addOpen ? h('div', { className: 'dsh-cpages-addform' },
              h('input', {
                className: 'dsh-cpages-note-input',
                autoFocus: true,
                value: addTarget,
                placeholder: translate('panel.addTarget'),
                onChange: event => setAddTarget(event.currentTarget.value),
              }),
              h('input', {
                className: 'dsh-cpages-note-input',
                value: addTitle,
                placeholder: translate('panel.addTitle'),
                onChange: event => setAddTitle(event.currentTarget.value),
              }),
              h('input', {
                className: 'dsh-cpages-note-input',
                value: addFolder,
                placeholder: translate('panel.addFolder'),
                onChange: event => setAddFolder(event.currentTarget.value),
              }),
              h('div', { className: 'dsh-cpages-editor-row' },
                h('button', { type: 'button', className: 'dsh-cpages-button', disabled: addBusy, onClick: () => submitAdd() }, translate('panel.addSubmit')),
                h('button', { type: 'button', className: 'dsh-cpages-button', onClick: () => setAddOpen(false) }, translate('panel.cancel')))) : null,
            shelfPicker ? h('div', { className: 'dsh-cpages-shelfpicker' },
              h(EmojiPicker, {
                rows: emojiRows,
                query: shelfQuery,
                setQuery: setShelfQuery,
                onPick: icon => saveShelfIcon(icon),
              })) : null,
            folderIconFor !== null ? h('div', { className: 'dsh-cpages-shelfpicker' },
              h('div', { className: 'dsh-cpages-menu-label' }, translate('panel.iconOf', { folder: folderIconFor })),
              h(EmojiPicker, {
                rows: emojiRows,
                query: folderQuery,
                setQuery: setFolderQuery,
                onPick: icon => saveFolderIcon(icon),
                onReset: () => saveFolderIcon(''),
              })) : null,
            notice === null ? null : h('div', { className: 'dsh-cpages-notice' }, notice),
            undo === null ? null : h('div', { className: 'dsh-cpages-notice dsh-cpages-undo' },
              h('span', null, translate('panel.removedShort', { title: undo.title })),
              h('button', { type: 'button', className: 'dsh-cpages-button', onClick: () => undoRemove() }, translate('panel.undo'))),
            body,
            h('div', { className: 'dsh-cpages-footnote' }, translate('panel.footnote')));
        }

        /**
         * The left-rail entry: dock the shelf as a right-Sidebar tab of the
         * current conversation instead of replacing the main panel. The click is
         * intercepted on the rail's own button, before it switches panels, so the
         * Session is still mounted and the tab has somewhere to open. With no
         * Session mounted the click falls through to the full-page panel.
         */
        function ShelfIcon(props) {
          const host = useRef(null);
          const shelfIcon = useShelfIconValue();
          useEffect(() => {
            const button = host.current === null ? null : host.current.closest('button');
            if (button === null) return undefined;
            const onClick = event => {
              try {
                ctx.sidebarRight.openTab(SHELF_KIND, { params: { shelf: true } });
              } catch {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
            };
            button.addEventListener('click', onClick, true);
            return () => { button.removeEventListener('click', onClick, true); };
          }, []);
          return h('span', { ref: host },
            shelfIcon !== '' ? h('span', { className: 'dsh-cpages-emoji-glyph' }, shelfIcon) : h(ShelfGlyph, { size: props && props.size ? props.size : 18 }));
        }

        /** The docked shelf's tab chip. */
        function ShelfTabTitle() {
          useLocaleTick();
          return h('span', { className: 'dsh-cpages-tabtitle' },
            h(ShelfGlyph, { size: 13 }),
            h('span', { className: 'dsh-cpages-tabtitle-text' }, translate('tab.shelf')));
        }

        /** One page rendered inside its right-Sidebar tab. */
        function PageTabBody({ useTabInfo }) {
          useLocaleTick();
          const { tab } = useTabInfo();
          const navigation = tab.navigation || { params: undefined, revision: 0 };
          const params = navigation.params !== null && typeof navigation.params === 'object' ? navigation.params : null;
          const [revision, setRevision] = useState(0);
          const hasParams = params !== null && typeof params.id === 'string' && params.id !== '';
          const remembered = hasParams ? null : readBindings()[tab.id];
          const bound = hasParams ? params : (remembered !== null && typeof remembered === 'object' ? remembered : readBindings()._last);
          const pageId = bound !== null && typeof bound === 'object' && typeof bound.id === 'string' ? bound.id : '';
          const pageTitle = bound !== null && typeof bound === 'object' && typeof bound.title === 'string' ? bound.title : tab.title;
          const pageKind = bound !== null && typeof bound === 'object' && typeof bound.kind === 'string' ? bound.kind : '';

          useEffect(() => {
            if (params === null || typeof params.id !== 'string' || params.id === '') return;
            rememberBinding(tab.id, { id: params.id, title: params.title, kind: params.kind, target: params.target, group: params.group });
          }, [tab.id, params === null ? '' : params.id]);

          if (pageId === '') {
            return h('div', { className: 'dsh-cpages-tabmissing' },
              h('div', { className: 'dsh-cpages-empty-card' },
                h('div', { className: 'dsh-cpages-empty-icon' }, h(ShelfGlyph, { size: 22 })),
                h('div', { className: 'dsh-cpages-empty-title' }, translate('tab.missing.title')),
                h('p', { className: 'dsh-cpages-empty-body' }, translate('tab.missing.body')),
                h('button', {
                  type: 'button',
                  className: 'dsh-cpages-button',
                  onClick: () => { ctx.layout.selectPanel(PANEL_ID); },
                }, translate('tab.missing.action'))));
          }

          const source = viewUrl(pageId, `${navigation.revision || 0}-${revision}`);
          // A file page is authored outside DSH, so it runs in an opaque origin:
          // scripts may run, but they cannot read this app's DOM or cookies. A
          // URL page belongs to another server that may need its own origin for
          // its own fetches, so its sandbox keeps same-origin.
          const sandbox = pageKind === 'url'
            ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads'
            : 'allow-scripts allow-forms allow-popups allow-modals allow-downloads';
          return h('div', { className: 'dsh-cpages-tab' },
            h('div', { className: 'dsh-cpages-tabbar' },
              h(KindGlyph, { kind: pageKind, size: 13 }),
              h('span', { className: 'dsh-cpages-tabname' }, String(pageTitle || '')),
              h('span', { className: 'dsh-cpages-spacer' }),
              h('button', {
                type: 'button',
                className: 'dsh-cpages-icon-button',
                title: translate('tab.reload'),
                'aria-label': translate('tab.reload'),
                onClick: () => setRevision(value => value + 1),
              }, h(ReloadGlyph, { size: 14 })),
              h('button', {
                type: 'button',
                className: 'dsh-cpages-icon-button',
                title: translate('tab.openExternal'),
                'aria-label': translate('tab.openExternal'),
                onClick: () => { window.open(source, '_blank', 'noopener,noreferrer'); },
              }, h(ExternalGlyph, { size: 14 }))),
            h('iframe', {
              className: 'dsh-cpages-tabframe',
              src: source,
              title: String(pageTitle || ''),
              sandbox,
              referrerPolicy: 'no-referrer',
            }));
        }

        /** The tab chip: a page glyph and the bound page's title. */
        function PageTabTitle({ useTabInfo }) {
          useLocaleTick();
          const { tab } = useTabInfo();
          const navigation = tab.navigation || { params: undefined };
          const params = navigation.params !== null && typeof navigation.params === 'object' ? navigation.params : null;
          const bound = params !== null && typeof params.id === 'string' && params.id !== ''
            ? params
            : (readBindings()[tab.id] || readBindings()._last);
          const title = bound !== null && typeof bound === 'object' && typeof bound.title === 'string' && bound.title !== ''
            ? bound.title
            : tab.title;
          const kind = bound !== null && typeof bound === 'object' && typeof bound.kind === 'string' ? bound.kind : '';
          return h('span', { className: 'dsh-cpages-tabtitle' },
            h(KindGlyph, { kind, size: 13 }),
            h('span', { className: 'dsh-cpages-tabtitle-text' }, String(title || translate('tab.label'))));
        }

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          locale: NS,
          label: () => t('panel.label'),
        }, ShelfIcon));

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, PageShelf));

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          title: () => t('tab.label'),
        }), 'custom-pages: tab type');

        ctx.slots.inject('sidebar.right.pane.tab', function* () {
          yield ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TAB_ID,
            locale: NS,
          }, PageTabBody);
          yield ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: SHELF_TAB_ID,
            locale: NS,
          }, () => h(PageShelf, null));
        });

        ctx.slots.inject('sidebar.right.pane.tab.title', function* () {
          yield ctx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: TAB_ID,
            locale: NS,
          }, PageTabTitle);
          yield ctx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: SHELF_TAB_ID,
            locale: NS,
          }, ShelfTabTitle);
        });

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: SHELF_TAB_ID,
          kind: SHELF_KIND,
          title: () => t('tab.shelf'),
        }), 'custom-pages: shelf tab type');
      },
    };
  },
});
