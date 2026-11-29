(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoreApp = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const LIBRARY_KEY = 'scorelab.library.v1';
  const SYNC_BASE_KEY = 'scorelab.syncbase.v1';
  const SYNC_BASES_KEY = 'scorelab.syncbases.v2';
  const FILE_SYNC_BASE_KEY = 'scorelab.filesyncbase.v1';
  const CATEGORIES = ['音符', '谱/调拍/速', '小节', '和弦', '线', '歌词', '指法', '临时记号', '装饰音', '奏法', '力度', '连音符'];
  const clone = value => JSON.parse(JSON.stringify(value));
  const makeId = prefix => prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);

  function cleanLibrary(candidate, core) {
    if (!candidate || candidate.version !== 1 || !Array.isArray(candidate.documents) || !Array.isArray(candidate.folders)) throw new Error('Invalid library data');
    const folders = candidate.folders.filter(f => f && typeof f.id === 'string' && typeof f.name === 'string' && f.name.length <= 80).map(f => ({ id: f.id, name: f.name }));
    const folderIds = new Set(folders.map(f => f.id));
    const documents = candidate.documents.map(item => {
      const doc = core.deserialize(JSON.stringify(item));
      return Object.assign(doc, {
        folderId: folderIds.has(item.folderId) ? item.folderId : null,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date(0).toISOString()
      });
    });
    const ids = new Set(documents.map(d => d.id));
    return { version: 1, folders, documents, activeId: ids.has(candidate.activeId) ? candidate.activeId : null };
  }

  function createApp(deps) {
    deps = deps || {};
    const core = deps.core || (typeof globalThis !== 'undefined' && globalThis.ScoreCore);
    const notation = deps.notation || (typeof globalThis !== 'undefined' && globalThis.ScoreNotation);
    const audio = deps.audio || (typeof globalThis !== 'undefined' && globalThis.ScoreAudio);
    const audioImport = deps.audioImport || (typeof globalThis !== 'undefined' && globalThis.ScoreAudioImport);
    const midi = deps.midi || (typeof globalThis !== 'undefined' && globalThis.ScoreMIDI);
    const recognition = deps.recognition || (typeof globalThis !== 'undefined' && globalThis.ScoreRecognition);
    const visuals = deps.visuals || (typeof globalThis !== 'undefined' && globalThis.ScoreEditorVisuals);
    const sync = deps.sync || (typeof globalThis !== 'undefined' && globalThis.ScoreSync);
    const media = deps.media || (typeof globalThis !== 'undefined' && globalThis.ScoreMedia);
    const mp3Encoder = deps.mp3Encoder || (typeof globalThis !== 'undefined' && globalThis.lamejs);
    const configuredSyncProvider = deps.syncProvider || null;
    const referenceDemo = deps.referenceDemo === true;
    const referenceScore = deps.referenceScore || (typeof globalThis !== 'undefined' && globalThis.ScoreReferenceScore) || (typeof module === 'object' && module.exports ? require('./reference-score.js') : null);
    if (!core || !notation || !audio) throw new Error('Score core, notation and audio modules are required');
    const win = deps.window || (typeof window !== 'undefined' ? window : null);
    const docObject = deps.document || (win && win.document) || (typeof document !== 'undefined' ? document : null);
    const rootElement = deps.root || (docObject && docObject.getElementById('app')) || null;
    let storage = deps.storage;
    if (!storage && win) { try { storage = win.localStorage; } catch (_) {} }
    let library = { version: 1, folders: [], documents: [], activeId: null };
    let syncBaseText = null;
    let syncBases = Object.create(null);
    let fileSyncBaseText = null;
    let syncInFlight = false;
    let syncSettingsInFlight = false;
    let pendingSyncCommit = null;
    let libraryRevision = 0;
    let history = null;
    let screen = 'library';
    let panel = '音符';
    let selectedPartId = null;
    let selectedMeasureId = null;
    let selectedEventId = null;
    let cursorIndex = 0;
    let selectedVerse = 0;
    let pendingSpan = null;
    let spanStartId = null;
    let keyboardVisible = false;
    let originalView = false;
    let originalZoom = 1;
    const originalPaperPosition = { original: { top: 0, left: 0 }, editor: { top: 0, left: 0 } };
    let autoAdvance = true;
    let audioSession = null;
    let saveTimer = null;
    let persistRevision = 0;
    let persistTail = Promise.resolve();
    let persistState = 'idle';
    let persistError = '';
    let lastSavedAt = null;
    let statusText = '';
    let statusUpdatedAt = 0;
    let nativeSyncConfig = null;
    let input = { midi: 60, duration: 4, dots: 0, tuplet: null, voice: 1, staff: 1 };
    let folderFilter = '';
    const midiInput = midi && typeof midi.createInput === 'function' ? midi.createInput({
      bridge, onChord: ({ notes }) => {
        if (history && screen === 'editor' && midiInput.getState().connectedId !== null) insertMIDIChord(notes);
      }
    }) : null;
    let detachMIDI = null;
    if (midiInput && win) {
      win.ScoreNative = win.ScoreNative || {};
      detachMIDI = midiInput.attachCallbacks(win.ScoreNative);
    }

    function activeScore() { return history ? history.score : null; }
    function activeRecord() { return library.documents.find(d => d.id === library.activeId) || null; }
    function setStatus(text) {
      statusText = String(text || ''); statusUpdatedAt = Date.now();
      if (rootElement) {
        const el = rootElement.querySelector('[data-status]');
        if (el) renderStatus(el, true);
      }
    }
    function findEvent(eventId, score) {
      score = score || activeScore();
      if (!score) return null;
      for (const part of score.parts) for (let mi = 0; mi < part.measures.length; mi++) {
        const measure = part.measures[mi];
        const index = measure.events.findIndex(e => e.id === eventId);
        if (index >= 0) return { part, measure, measureIndex: mi, index, event: measure.events[index] };
      }
      return null;
    }
    function sameScoreContent(first, second) {
      const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
      return canonical(savedScore(first)) === canonical(savedScore(second));
    }
    function updateRecord() {
      if (!history) return null;
      const score = savedScore(history.score);
      const old = library.documents.find(item => item.id === score.id);
      const unchanged = old && sameScoreContent(old, score);
      const record = Object.assign(score, { folderId: old && old.folderId || null,
        updatedAt: unchanged && typeof old.updatedAt === 'string' ? old.updatedAt : new Date().toISOString() });
      const index = library.documents.findIndex(d => d.id === score.id);
      if (index < 0) library.documents.push(record); else library.documents[index] = record;
      library.activeId = score.id;
      return record;
    }
    function bridge(action, payload) {
      if (deps.native) {
        if (typeof deps.native[action] === 'function') return Promise.resolve(deps.native[action](payload || {}));
        if (typeof deps.native.call === 'function') return Promise.resolve(deps.native.call(action, payload || {}));
      }
      const handler = win && win.webkit && win.webkit.messageHandlers && win.webkit.messageHandlers.score;
      if (!handler || typeof handler.postMessage !== 'function') return Promise.reject(new Error('Native bridge unavailable'));
      win.ScoreNative = win.ScoreNative || {};
      const native = win.ScoreNative;
      native._pending = native._pending || new Map();
      native.resolve = native.resolve || function (id, value) { const row = native._pending.get(id); if (row) { native._pending.delete(id); row.resolve(value); } };
      native.reject = native.reject || function (id, message) { const row = native._pending.get(id); if (row) { native._pending.delete(id); row.reject(new Error(String(message || 'Native operation failed'))); } };
      const id = makeId('request');
      return new Promise((resolve, reject) => {
        let timer = null, settled = false;
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          native._pending.delete(id);
          callback(value);
        };
        native._pending.set(id, { resolve: value => finish(resolve, value), reject: error => finish(reject, error) });
        // Picker/share flows finish on the user's completion or cancellation.
        // Native PDF generation has its own 60-second watchdog before sharing.
        if (!['pick', 'share', 'pdf'].includes(action)) timer = setTimeout(() => finish(reject, new Error('Native operation timed out')), 30000);
        try { handler.postMessage({ id, action, payload: payload || {} }); }
        catch (error) { finish(reject, error); }
      });
    }
    function nativeSyncProvider() {
      return {
        syncKey: nativeSyncConfig && nativeSyncConfig.configured ? JSON.stringify(['webdav', new URL(nativeSyncConfig.endpoint).href, nativeSyncConfig.username]) : null,
        load: async () => {
          try { return await bridge('webdav-load', {}); }
          catch (error) { if (/^SYNC_CONFLICT:/.test(error.message)) { error.code = 'SYNC_CONFLICT'; error.message = error.message.slice(14); } throw error; }
        },
        save: async (snapshot, etag) => {
          try { return await bridge('webdav-save', { snapshot, etag }); }
          catch (error) { if (/^SYNC_CONFLICT:/.test(error.message)) { error.code = 'SYNC_CONFLICT'; error.message = error.message.slice(14); } throw error; }
        }
      };
    }
    async function refreshNativeSyncConfig() {
      try {
        const value = await bridge('sync-config-get', {});
        nativeSyncConfig = value && typeof value === 'object' ? {
          endpoint: typeof value.endpoint === 'string' ? value.endpoint : '',
          username: typeof value.username === 'string' ? value.username : '',
          configured: value.hasPassword === true
        } : null;
      } catch (_) { nativeSyncConfig = null; }
      return nativeSyncConfig;
    }
    async function saveNativeSyncSettings(value) {
      if (syncInFlight || syncSettingsInFlight) throw syncBusyError();
      syncSettingsInFlight = true;
      try {
        value = value || {};
        const endpoint = String(value.endpoint || '').trim();
        const username = String(value.username || '').trim();
        const password = String(value.password || '');
        let parsed;
        try { parsed = new URL(endpoint); } catch (_) { throw new Error('请输入有效的 NAS 地址。'); }
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error('NAS 同步地址必须使用不含凭据的 HTTPS 链接。');
        if (!username || username.length > 256 || username.includes(':')) throw new Error('请输入有效的 NAS 用户名。');
        if (password.length > 1024) throw new Error('NAS 密码长度超过限制。');
        const sameSavedAccount = nativeSyncConfig && nativeSyncConfig.configured && nativeSyncConfig.endpoint === endpoint && nativeSyncConfig.username === username;
        if (password) {
          await bridge('sync-config-save', { endpoint, username, password });
          nativeSyncConfig = { endpoint, username, configured: true };
        } else if (!sameSavedAccount) throw new Error('首次设置或更改 NAS 账户时，请输入密码。');
        // Transfer the settings lock to syncNow without an asynchronous gap.
        syncSettingsInFlight = false;
        return await syncNow(nativeSyncProvider());
      } finally { syncSettingsInFlight = false; }
    }
    async function clearNativeSyncSettings() {
      if (syncInFlight || syncSettingsInFlight) throw syncBusyError();
      syncSettingsInFlight = true;
      try {
        await bridge('sync-config-clear', {});
        nativeSyncConfig = { endpoint: '', username: '', configured: false };
        setStatus('NAS 同步凭据已从此设备清除。');
        renderRoot();
        return true;
      } finally { syncSettingsInFlight = false; }
    }
    function syncBusyError() {
      const error = new Error('NAS 同步正在进行，请等待完成后再修改设置或重新同步。');
      error.code = 'SYNC_BUSY';
      return error;
    }
    function renderRoot() {
      if (!rootElement || !docObject) return;
      const oldPaper = rootElement.querySelector('.paper-scroll');
      const oldCategories = rootElement.querySelector('.category-scroll');
      const scrollTop = oldPaper ? oldPaper.scrollTop : 0;
      const paperScrollLeft = oldPaper ? oldPaper.scrollLeft : 0;
      const scrollLeft = oldCategories ? oldCategories.scrollLeft : 0;
      rootElement.replaceChildren();
      rootElement.className = 'app-shell' + (screen === 'editor' && history ? ' screen-editor' : '');
      if (screen === 'editor' && history) renderEditor(); else renderLibrary();
      const paper = rootElement.querySelector('.paper-scroll');
      const categories = rootElement.querySelector('.category-scroll');
      if (paper) paper.scrollTop = scrollTop;
      if (paper) paper.scrollLeft = paperScrollLeft;
      if (categories) categories.scrollLeft = scrollLeft;
    }
    function hasNativePersistence() {
      return !!((deps.native && (typeof deps.native.save === 'function' || typeof deps.native.call === 'function')) ||
        (win && win.webkit && win.webkit.messageHandlers && win.webkit.messageHandlers.score && typeof win.webkit.messageHandlers.score.postMessage === 'function'));
    }
    function saveSummary() {
      return persistError ? '⚠ 保存失败，尚未确认写入' : persistState === 'saved' ? '✓ 已保存到此设备' : persistState === 'pending' ? '正在保存…' : '尚未保存';
    }
    function updateSaveUI() {
      if (!rootElement) return;
      const summary = rootElement.querySelector('[data-save-summary]');
      const detail = rootElement.querySelector('[data-save-detail]');
      if (summary) summary.textContent = saveSummary();
      if (detail) detail.textContent = lastSavedAt ? '最近成功保存：' + lastSavedAt.toLocaleTimeString() : '尚无成功保存记录';
      const status = rootElement.querySelector('[data-status]');
      if (status) renderStatus(status);
    }
    function saved(revision) {
      if (revision !== persistRevision) return;
      const previousError = persistError;
      persistState = 'saved'; persistError = ''; lastSavedAt = new Date();
      if (previousError && statusText === previousError) { statusText = '已保存到此设备。'; statusUpdatedAt = Date.now(); }
      updateSaveUI();
    }
    function saveFailed(error, revision) {
      if (revision !== persistRevision) return;
      persistState = 'error';
      persistError = '保存失败：' + String(error && error.message || error || '存储不可用') + '。当前编辑仍在内存中，请重试保存或立即导出备份。';
      setStatus(persistError); updateSaveUI();
    }
    function stagePersist() {
      const revision = ++persistRevision, state = clone(library), native = hasNativePersistence();
      persistState = 'pending';
      try {
        if (storage) storage.setItem(LIBRARY_KEY, JSON.stringify(state));
        else if (!native) throw new Error('当前环境没有可用的本地存储');
      } catch (error) {
        // In the iOS host the atomic native file is authoritative; a full
        // optional WebKit cache must not prevent that file from being saved.
        if (!native) { saveFailed(error, revision); return { revision, error }; }
      }
      if (!native) saved(revision); else updateSaveUI();
      return { revision, state, native };
    }
    function persist(staged) {
      if (staged.error) return Promise.reject(staged.error);
      if (!staged.native) {
        try { finishPendingSyncCommit(staged.revision); return Promise.resolve(true); }
        catch (error) { saveFailed(error, staged.revision); return Promise.reject(error); }
      }
      // Serialize immutable snapshots so an older slow write cannot replace a
      // newer file. A failed write does not poison later retries in the queue.
      const operation = persistTail.then(async () => {
        const result = await bridge('save', { state: staged.state });
        if (result === false) throw new Error('设备未确认保存成功');
        finishPendingSyncCommit(staged.revision);
        saved(staged.revision); return true;
      }).catch(error => { saveFailed(error, staged.revision); throw error; });
      persistTail = operation.catch(() => {});
      return operation;
    }
    function requestSave() {
      libraryRevision += 1;
      updateRecord();
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      const staged = stagePersist();
      if (staged.native) saveTimer = setTimeout(() => { saveTimer = null; persist(staged).catch(() => {}); }, 350);
      else if (pendingSyncCommit) persist(staged).catch(() => {});
    }
    function execute(command, message) {
      if (!history) return null;
      try {
        const score = history.execute(command);
        if (!score.parts.some(p => p.id === selectedPartId)) selectedPartId = score.parts[0].id;
        updateRecord(); requestSave();
        if (message) setStatus(message);
        return score;
      } catch (error) { setStatus(error.message); return null; }
    }
    function savedScore(item) {
      const score = core.clone(item);
      delete score.folderId; delete score.updatedAt;
      return score;
    }
    function initialize() {
      try {
        const stored = storage && storage.getItem(LIBRARY_KEY);
        if (stored) library = cleanLibrary(JSON.parse(stored), core);
      } catch (_) { library = { version: 1, folders: [], documents: [], activeId: null }; statusText = '本地曲库无法读取，已打开空曲库。'; }
      try {
        syncBaseText = storage && storage.getItem(SYNC_BASE_KEY);
        if (syncBaseText && sync) sync.parseSnapshot(syncBaseText);
      } catch (_) { syncBaseText = null; }
      try {
        const savedBases = storage && storage.getItem(SYNC_BASES_KEY);
        const parsed = savedBases ? JSON.parse(savedBases) : null;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [key, text] of Object.entries(parsed)) {
            try { sync.parseSnapshot(text); syncBases[key] = text; } catch (_) {}
          }
        }
      } catch (_) { syncBases = Object.create(null); }
      try {
        fileSyncBaseText = storage && storage.getItem(FILE_SYNC_BASE_KEY);
        if (fileSyncBaseText && sync) sync.parseSnapshot(fileSyncBaseText);
      } catch (_) { fileSyncBaseText = null; }
      renderRoot();
      return bridge('load', {}).then(value => {
        if (value) {
          try { library = cleanLibrary(value, core); if (library.activeId) openDocument(library.activeId, false); else renderRoot(); }
          catch (_) { setStatus('原生曲库文件无效，使用此设备的本地副本。'); }
        } else if (library.activeId && library.documents.some(d => d.id === library.activeId)) openDocument(library.activeId, false);
        return refreshNativeSyncConfig().then(() => { renderRoot(); return clone(library); });
      }).catch(() => {
        if (library.activeId && library.documents.some(d => d.id === library.activeId)) openDocument(library.activeId, false);
        else renderRoot();
        return refreshNativeSyncConfig().then(() => { renderRoot(); return clone(library); });
      });
    }
    function screenshotReferenceScore() {
      if (!referenceScore || typeof referenceScore.create !== 'function') throw new Error('演示谱面资源未加载，请刷新预览。');
      return referenceScore.create(core);
    }
    function createDocument(templateId, options) {
      originalView = false; originalZoom = 1;
      if (midiInput) midiInput.reset('document-changed');
      let score = core.createScore(templateId || 'piano');
      if (referenceDemo && !(options && options.empty) && (templateId || 'piano') === 'piano') score = screenshotReferenceScore(score);
      else score.title = core.TEMPLATES.find(t => t.id === (templateId || 'piano')).name;
      library.documents.push(Object.assign(score, { folderId: folderFilter || null, updatedAt: new Date().toISOString() }));
      library.activeId = score.id; history = new core.History(score); selectedPartId = score.parts[0].id;
      selectedMeasureId = score.parts[0].measures[0].id; selectedEventId = null; cursorIndex = 0; selectedVerse = 0; screen = 'editor'; panel = '音符';
      if (referenceDemo && !(options && options.empty)) {
        const firstNote = score.parts[0].measures[0].events.find(event => event.staff === 1 && event.type === 'note');
        if (firstNote) { selectedEventId = firstNote.id; cursorIndex = 1; }
      }
      requestSave(); renderRoot(); setStatus(referenceDemo ? '已打开可编辑示例，刷新后恢复初始谱面。' : '新乐谱已创建，并会自动保存在本地。'); return history.score;
    }
    function openDocument(id, redraw) {
      const item = library.documents.find(d => d.id === id);
      if (!item) throw new Error('找不到这份乐谱');
      originalView = false; originalZoom = 1;
      if (midiInput) midiInput.reset('document-changed');
      const score = core.deserialize(JSON.stringify(savedScore(item)));
      history = new core.History(score); library.activeId = id; selectedPartId = score.parts[0].id;
      selectedMeasureId = score.parts[0].measures[0].id; selectedEventId = null; cursorIndex = 0; selectedVerse = 0;
      screen = 'editor'; if (redraw !== false) renderRoot(); return history.score;
    }
    function closeEditor() { if (audioSession) stop(); if (midiInput) midiInput.reset('editor-closed'); screen = 'library'; history = null; selectedEventId = null; requestSave(); renderRoot(); }
    function checkedFolderName(name, exceptId) {
      name = String(name || '').trim();
      if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) throw new Error('文件夹名称需为 1 至 80 个有效字符。');
      if (library.folders.some(f => f.id !== exceptId && f.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error('同名文件夹已存在。');
      return name;
    }
    function createFolder(name) {
      name = checkedFolderName(name);
      const folder = { id: makeId('folder'), name }; library.folders.push(folder); requestSave(); renderRoot(); return folder.id;
    }
    function renameFolder(id, name) {
      const folder = library.folders.find(item => item.id === id);
      if (!folder) throw new Error('找不到文件夹');
      folder.name = checkedFolderName(name, id);
      requestSave(); renderRoot(); return clone(folder);
    }
    function deleteFolder(id) {
      const index = library.folders.findIndex(item => item.id === id);
      if (index < 0) throw new Error('找不到文件夹');
      library.folders.splice(index, 1);
      for (const item of library.documents) if (item.folderId === id) item.folderId = null;
      if (folderFilter === id) folderFilter = '';
      requestSave(); renderRoot(); return true;
    }
    function checkedDocumentName(value) {
      const name = typeof value === 'string' ? value.trim() : '';
      if (!name) throw new Error('请输入乐谱名称。');
      return name;
    }
    function renameDocument(id, name) {
      const item = library.documents.find(record => record.id === id);
      if (!item) throw new Error('找不到这份乐谱');
      const title = checkedDocumentName(name);
      const source = history && history.score.id === id ? history.score : savedScore(item);
      core.serialize(Object.assign(core.clone(source), { title }));
      if (history && history.score.id === id) history.execute({ type: 'metadata', patch: { title } });
      else { item.title = title; item.updatedAt = new Date().toISOString(); }
      requestSave(); renderRoot(); return core.clone(library.documents.find(record => record.id === id));
    }
    function duplicateDocument(id, name) {
      const item = library.documents.find(record => record.id === id);
      if (!item) throw new Error('找不到这份乐谱');
      const source = history && history.score.id === id ? history.score : savedScore(item);
      const copy = core.deserialize(core.serialize(source));
      copy.title = checkedDocumentName(name === undefined ? (copy.title || '未命名乐谱') + ' 副本' : name);
      const occupied = new Set(library.documents.flatMap(record => [record.id, ...record.parts.flatMap(part => [part.id, ...part.measures.flatMap(measure => [measure.id, ...measure.events.map(event => event.id)])]), ...record.spanners.map(span => span.id)]));
      const remapped = new Map(); let serial = 0;
      const freshId = (oldId, prefix) => {
        let next;
        do { next = makeId(prefix) + '-' + (++serial).toString(36); } while (occupied.has(next));
        occupied.add(next); remapped.set(oldId, next); return next;
      };
      copy.id = freshId(copy.id, 'score');
      for (const part of copy.parts) {
        part.id = freshId(part.id, 'p');
        for (const measure of part.measures) {
          measure.id = freshId(measure.id, 'm');
          for (const event of measure.events) event.id = freshId(event.id, 'e');
        }
      }
      for (const span of copy.spanners) {
        span.id = freshId(span.id, 'span');
        span.fromId = remapped.get(span.fromId); span.toId = remapped.get(span.toId);
      }
      core.serialize(copy);
      const record = Object.assign(copy, { folderId: item.folderId || null, updatedAt: new Date().toISOString() });
      library.documents.push(record); requestSave(); renderRoot(); return core.clone(record);
    }
    function deleteDocument(id) {
      const index = library.documents.findIndex(item => item.id === id);
      if (index < 0) throw new Error('找不到这份乐谱');
      if (history && history.score.id === id) {
        if (audioSession) stop();
        if (midiInput) midiInput.reset('document-deleted');
        history = null; screen = 'library'; selectedPartId = null; selectedMeasureId = null; selectedEventId = null;
        cursorIndex = 0; selectedVerse = 0; pendingSpan = null; spanStartId = null; keyboardVisible = false;
      }
      if (library.activeId === id) library.activeId = null;
      library.documents.splice(index, 1);
      requestSave(); renderRoot(); return true;
    }
    function moveDocument(id, folderId) {
      const item = library.documents.find(d => d.id === id);
      if (!item) throw new Error('找不到这份乐谱');
      if (folderId && !library.folders.some(f => f.id === folderId)) throw new Error('找不到文件夹');
      item.folderId = folderId || null; requestSave(); renderRoot(); return true;
    }
    function searchLibrary(query) {
      const q = String(query || '').trim().toLocaleLowerCase();
      return library.documents.filter(item => (folderFilter === '__loose' ? !item.folderId : !folderFilter || item.folderId === folderFilter) && (!q || [item.title, item.subtitle, item.composer, item.lyricist, ...item.parts.flatMap(p => [p.name, p.instrument])].some(v => String(v || '').toLocaleLowerCase().includes(q)))).map(item => core.clone(item));
    }
    function setInput(patch) {
      input = Object.assign({}, input, patch || {});
      if (input.midi < 0) input.midi = 0;
      if (input.midi > 127) input.midi = 127;
      if (!Number.isFinite(input.midi)) input.midi = 60;
      if (rootElement && screen === 'editor') renderRoot();
      return clone(input);
    }
    function selectEvent(id, measureId) {
      const target = findEvent(id);
      if (!target) return false;
      selectedPartId = target.part.id; selectedEventId = id; selectedMeasureId = target.measure.id; cursorIndex = target.index + 1;
      if (pendingSpan && spanStartId && spanStartId !== id) {
        execute({ type: 'add-span', span: { id: makeId('span'), type: pendingSpan.type, fromId: spanStartId, toId: id, text: pendingSpan.text } }, '连线已添加。');
        pendingSpan = null; spanStartId = null;
      }
      renderRoot(); return true;
    }
    function selectMeasure(id) { selectedMeasureId = id; selectedEventId = null; cursorIndex = 0; renderRoot(); }
    function setPanel(value) { if (CATEGORIES.includes(value)) { panel = value; renderRoot(); } }
    function undo() { if (!history || !history.canUndo) return false; const score = history.undo(); if (!findEvent(selectedEventId, score)) selectedEventId = null; updateRecord(); requestSave(); renderRoot(); return true; }
    function redo() { if (!history || !history.canRedo) return false; history.redo(); updateRecord(); requestSave(); renderRoot(); return true; }
    function updateMetadata(patch) { const result = execute({ type: 'metadata', patch }); if (result) renderRoot(); return result; }
    function setNotation(value, partId) { const result = execute({ type: 'notation', notation: value, ...(partId ? { partId } : {}) }, '谱种已切换。'); if (result) renderRoot(); return result; }
    function transpose(semitones, partId) { const result = execute({ type: 'transpose', semitones: Number(semitones), ...(partId ? { partId } : {}) }, '移调完成。'); if (result) renderRoot(); return result; }
    function addMeasure(position) {
      const score = activeScore(); if (!score) return null;
      const part = score.parts.find(p => p.id === selectedPartId) || score.parts[0];
      const id = selectedMeasureId || part.measures[0].id;
      const updated = execute({ type: 'add-measure', measureId: id, position: position || 'after' }, '已添加小节。');
      if (updated) { const measureIndex = part.measures.findIndex(m => m.id === id); const activePart = updated.parts.find(p => p.id === selectedPartId) || updated.parts[0]; const next = activePart.measures[measureIndex + (position === 'before' ? 0 : 1)]; selectedMeasureId = next && next.id; cursorIndex = 0; }
      renderRoot(); return updated;
    }
    function deleteMeasure() {
      if (!selectedMeasureId) return null;
      const out = execute({ type: 'delete-measure', measureId: selectedMeasureId }, '已删除小节。');
      if (out) { const activePart = out.parts.find(p => p.id === selectedPartId) || out.parts[0]; selectedMeasureId = activePart.measures[0].id; cursorIndex = 0; selectedEventId = null; }
      renderRoot(); return out;
    }
    function currentMeasure() {
      const score = activeScore(); if (!score) return null;
      const part = score.parts.find(p => p.id === selectedPartId) || score.parts[0];
      return { score, part, measure: part.measures.find(m => m.id === selectedMeasureId) || part.measures[0] };
    }
    function insertionSlot(part, measureId, eventDuration) {
      const preferred = Math.max(0, part.measures.findIndex(m => m.id === measureId));
      for (let mi = preferred; mi < part.measures.length; mi++) {
        const measure = part.measures[mi];
        const lane = measure.events.filter(e => e.voice === input.voice && e.staff === input.staff);
        const used = lane.reduce((sum, e) => core.add(sum, core.durationOf(e)), core.fraction(0));
        const cap = core.measureCapacity(activeScore(), part.id, measure.id);
        if (core.compare(core.add(used, eventDuration), cap) <= 0) return { measure, mi, index: mi === preferred ? Math.min(cursorIndex, measure.events.length) : measure.events.length };
      }
      return null;
    }
    function insertEvent(type, midiNotes) {
      const context = currentMeasure(); if (!context) return null;
      try {
        const opts = { duration: input.duration, dots: input.dots, voice: input.voice, staff: input.staff, tuplet: input.tuplet ? clone(input.tuplet) : null };
        if (midiNotes) opts.pitches = midiNotes.map(note => core.midiToPitch(note));
        const event = type === 'rest' ? core.makeRest(opts) : core.makeNote(midiNotes ? midiNotes[0] : input.midi, opts);
        const slot = insertionSlot(context.part, context.measure.id, core.durationOf(event));
        if (!slot) { setStatus('当前声部的小节已满。请添加小节或更换声部。'); return null; }
        const score = execute({ type: 'insert', partId: context.part.id, measureId: slot.measure.id, index: slot.index, event }, type === 'rest' ? '休止符已插入。' : '音符已插入。');
        if (!score) return null;
        selectedMeasureId = slot.measure.id; selectedEventId = event.id; cursorIndex = slot.index + (autoAdvance ? 1 : 0);
        if (autoAdvance && input.tuplet) { /* the entered note retains the chosen tuplet; advance follows the normal cursor */ }
        renderRoot(); return event;
      } catch (error) { setStatus(error.message); return null; }
    }
    function insertNote() { return insertEvent('note'); }
    function insertMIDIChord(notes) {
      if (!Array.isArray(notes) || !notes.length || notes.length > 32 || notes.some(note => !Number.isInteger(note) || note < 0 || note > 127)) {
        setStatus('MIDI 和弦需要 1 至 32 个有效音高（0–127）。'); return null;
      }
      const pitches = [...new Set(notes)].sort((a,b) => a-b);
      input.midi = pitches[0];
      return insertEvent('note', pitches);
    }
    async function getMIDIDevices() {
      if (!midiInput) throw new Error('MIDI 输入模块未加载。');
      return midiInput.listDevices();
    }
    async function connectMIDI(id, channel) {
      if (!midiInput) throw new Error('MIDI 输入模块未加载。');
      if (channel !== undefined && (!Number.isInteger(channel) || channel < 0 || channel > 16)) throw new Error('MIDI 通道需为 0（全部）或 1–16。');
      await midiInput.connect(id);
      if (channel !== undefined) midiInput.setChannel(channel);
      setStatus('MIDI 已连接。按下音符或和弦，松开全部琴键后录入一个拍位。');
      return midiInput.getState();
    }
    async function disconnectMIDI() {
      if (!midiInput) throw new Error('MIDI 输入模块未加载。');
      await midiInput.disconnect(); setStatus('MIDI 已断开。'); return midiInput.getState();
    }
    function insertRest() { return insertEvent('rest'); }
    function selectedPatch(patch) {
      if (!selectedEventId) { setStatus('请先点选一个音符。'); return null; }
      const result = execute({ type: 'update-event', eventId: selectedEventId, patch }, '音符已更新。'); renderRoot(); return result;
    }
    function addLyric(text) {
      const found = findEvent(selectedEventId); if (!found || found.event.type !== 'note') { setStatus('请先点选一个音符。'); return null; }
      const lyrics = found.event.lyrics.slice(); while (lyrics.length <= selectedVerse) lyrics.push(''); lyrics[selectedVerse] = String(text || '');
      return selectedPatch({ lyrics });
    }
    function addLyricVerse() { selectedVerse = Math.min(63, selectedVerse + 1); setStatus('已切换到第 ' + (selectedVerse + 1) + ' 段歌词。'); renderRoot(); return selectedVerse; }
    function removeLyricVerse() {
      if (selectedVerse === 0) { setStatus('至少保留一段歌词。'); return false; }
      const score = activeScore();
      const commands = [];
      for (const p of score.parts) for (const m of p.measures) for (const e of m.events) if (e.lyrics.length > selectedVerse) {
        const lyrics = e.lyrics.slice(); lyrics.splice(selectedVerse, 1); commands.push({ type: 'update-event', eventId: e.id, patch: { lyrics } });
      }
      if (commands.length) execute({ type: 'batch', commands }, '歌词段已移除。');
      selectedVerse--; renderRoot(); return true;
    }
    function beginSpan(type, text) {
      if (!selectedEventId) { setStatus('先点选连线的起始音符，再点终止音符。'); return false; }
      pendingSpan = { type, text: String(text || '') }; spanStartId = selectedEventId; setStatus('已选择起点，请点选另一个音符完成连线。'); return true;
    }
    function setDynamic(value) { return selectedPatch({ dynamic: value }); }
    function toggleArrayValue(field, value) {
      const found = findEvent(selectedEventId); if (!found) { setStatus('请先点选一个音符。'); return null; }
      const values = found.event[field].slice(); const index = values.indexOf(value); if (index >= 0) values.splice(index, 1); else values.push(value);
      return selectedPatch({ [field]: values });
    }
    function setAccidental(alter) {
      const found = findEvent(selectedEventId); if (!found || !found.event.pitches.length) { setStatus('请先点选一个有音高的音符。'); return null; }
      const pitch = found.event.pitches[0]; const midi = (pitch.octave + 1) * 12 + ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[pitch.step] + alter;
      if (midi < 0 || midi > 127) { setStatus('音高已到达 MIDI 范围边界。'); return null; }
      const changed = Object.assign({}, pitch, { midi, alter });
      const pitches = found.event.pitches.slice(); pitches[0] = changed;
      return selectedPatch({ pitches });
    }
    function adjustPitch(delta) {
      const found = findEvent(selectedEventId); if (!found || !found.event.pitches.length) { setStatus('请先点选一个有音高的音符。'); return null; }
      const pitches = found.event.pitches.map(p => Object.assign(core.midiToPitch(p.midi + Number(delta), activeScore().key < 0), { string: p.string, fret: p.fret }));
      return selectedPatch({ pitches });
    }
    function addChordTone(interval) {
      const found = findEvent(selectedEventId); if (!found || found.event.type !== 'note') { setStatus('请先点选一个音符。'); return null; }
      const midi = found.event.pitches[0].midi + Number(interval);
      if (midi > 127 || midi < 0 || found.event.pitches.some(p => p.midi === midi)) { setStatus('这个和弦音不可添加。'); return null; }
      const pitches = found.event.pitches.concat([core.midiToPitch(midi, activeScore().key < 0)]).sort((a, b) => a.midi - b.midi);
      return selectedPatch({ pitches });
    }
    function moveSelection(delta) {
      const score = activeScore(); if (!score) return false;
      const list = [];
      for (const p of score.parts) for (const m of p.measures) for (const e of m.events) list.push({ p, m, e });
      if (!list.length) return false;
      let at = list.findIndex(row => row.e.id === selectedEventId); at = Math.max(0, Math.min(list.length - 1, at + delta));
      selectEvent(list[at].e.id, list[at].m.id); return true;
    }
    function deleteSelection() {
      if (!selectedEventId) { setStatus('请先点选要删除的音符。'); return null; }
      const id = selectedEventId; selectedEventId = null; const result = execute({ type: 'delete', eventId: id }, '已删除音符。'); renderRoot(); return result;
    }
    function addPart() {
      const score = execute({ type: 'add-part', instrument: 'piano', name: '新声部', notation: activeScore().notation, staves: 1 }, '已添加声部。');
      if (score) selectedPartId = score.parts[score.parts.length - 1].id; renderRoot(); return score;
    }
    function render(options) {
      const score = activeScore(); if (!score) return null;
      const part = score.parts.find(p => p.id === selectedPartId) || score.parts[0];
      return notation.renderSVG(score, Object.assign({ width: 1000, selectedEventId, selectedMeasureId, selectedPartId, voice: input.voice, viewNotation: part.notation }, options || {}));
    }
    function exportFile(format) {
      const score = activeScore(); if (!score) throw new Error('请先打开一份乐谱。');
      const safe = (score.title || 'ScoreLab').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 100) || 'ScoreLab';
      if (format === 'svg') { const svg = render(); return { name: safe + '.svg', mime: 'image/svg+xml', data: svg.svg }; }
      if (format === 'json') return { name: safe + '.score.json', mime: 'application/json', data: core.serialize(score) };
      if (format === 'musicxml') return { name: safe + '.musicxml', mime: 'application/vnd.recordare.musicxml+xml', data: core.exportMusicXML(score) };
      if (format === 'midi') return { name: safe + '.mid', mime: 'audio/midi', data: core.exportMIDI(score) };
      if (format === 'wav') return { name: safe + '.wav', mime: 'audio/wav', data: audio.makeWav(core.buildTimeline(score)) };
      if (format === 'sync') return exportSyncSnapshot();
      if (format === 'mp3') {
        if (!media || typeof media.exportMp3 !== 'function') throw new Error('MP3 编码器不可用；可导出 WAV 或 MIDI。');
        return media.exportMp3(core.buildTimeline(score), { audio, encoder: mp3Encoder, title: score.title });
      }
      if (format === 'video') {
        throw new Error('视频导出需要异步画面录制，请使用编辑器的“视频”导出按钮。');
      }
      if (format === 'pdf') throw new Error('PDF 通过“导出 PDF”操作生成。');
      throw new Error('不支持的导出格式。');
    }

    function emptyLibrary() { return { version: 1, folders: [], documents: [], activeId: null }; }
    function finishPendingSyncCommit(revision) {
      if (!pendingSyncCommit || revision < pendingSyncCommit.minimumRevision) return;
      try { saveSyncBase(pendingSyncCommit.text, pendingSyncCommit.targetKey); }
      catch (error) {
        const failure = new Error('同步基线保存失败：' + String(error && error.message || error));
        failure.code = 'SYNC_BASE_SAVE_FAILED';
        throw failure;
      }
      pendingSyncCommit = null;
    }
    function saveSyncBase(text, targetKey) {
      sync.parseSnapshot(text);
      if (targetKey) {
        const next = Object.assign(Object.create(null), syncBases, { [targetKey]: text });
        if (storage) storage.setItem(SYNC_BASES_KEY, JSON.stringify(next));
        syncBases = next;
      } else {
        if (storage) storage.setItem(SYNC_BASE_KEY, text);
        syncBaseText = text;
      }
    }
    function saveFileSyncBase(text) {
      if (storage) storage.setItem(FILE_SYNC_BASE_KEY, text);
      fileSyncBaseText = text;
    }
    function exportSyncSnapshot() {
      if (!sync || typeof sync.createSnapshot !== 'function') throw new Error('同步文件功能不可用。');
      updateRecord();
      const text = sync.createSnapshot(library, { revision: (fileSyncBaseText ? sync.parseSnapshot(fileSyncBaseText).revision : 0) + 1 });
      saveFileSyncBase(text);
      requestSave();
      return { name: 'ScoreLab-乐谱库.scoresync.json', mime: 'application/vnd.scorelab.sync+json', data: text };
    }
    function mergeSyncSnapshot(value) {
      if (!sync || typeof sync.parseSnapshot !== 'function' || typeof sync.mergeLibraries !== 'function') throw new Error('同步文件功能不可用。');
      const text = typeof value === 'string' ? value : new TextDecoder().decode(value);
      const remote = sync.parseSnapshot(text);
      updateRecord();
      const base = fileSyncBaseText ? sync.parseSnapshot(fileSyncBaseText).library : emptyLibrary();
      const result = sync.mergeLibraries(base, library, remote.library);
      const merged = result.merged;
      for (const conflict of result.conflicts) {
        if (conflict.kind === 'document') {
          for (const [side, item] of [['本机', conflict.local], ['同步', conflict.remote]]) {
            if (!item) continue;
            const copy = clone(item);
            copy.id = makeId('conflict');
            copy.title = String(copy.title || '未命名乐谱').slice(0, 70) + '（' + side + '冲突副本）';
            merged.documents.push(copy);
          }
        } else if (conflict.kind === 'folder') {
          for (const [side, item] of [['本机', conflict.local], ['同步', conflict.remote]]) {
            if (item) merged.folders.push({ id: makeId('conflict-folder'), name: String(item.name || '文件夹').slice(0, 70) + '（' + side + '冲突）' });
          }
        }
      }
      keepActiveLocalConflict(merged, result.conflicts);
      adoptSyncLibrary(cleanLibrary(merged, core));
      saveFileSyncBase(sync.createSnapshot(remote.library, { revision: remote.revision }));
      requestSave();
      renderRoot();
      setStatus(result.conflicts.length ? '同步完成，发现 ' + result.conflicts.length + ' 处冲突；本机与同步版本已分别保留为副本。' : '同步文件已合并到曲库。');
      return { library: clone(library), conflicts: result.conflicts };
    }

    function syncLibrarySnapshot() {
      updateRecord();
      return clone(library);
    }

    function keepActiveLocalConflict(merged, conflicts) {
      if (!history) return;
      const activeId = history.score.id;
      const conflict = conflicts.find(item => item.kind === 'document' && item.id === activeId && item.local);
      if (!conflict) return;
      // A conflict is not an accepted remote replacement. Keep the local edit
      // in the current document as well as the explicit two-sided copies.
      const index = merged.documents.findIndex(item => item.id === activeId);
      if (index < 0) merged.documents.push(clone(conflict.local));
      else merged.documents[index] = clone(conflict.local);
      merged.activeId = activeId;
    }

    function adoptSyncLibrary(nextLibrary) {
      const previous = history && history.score;
      library = nextLibrary;
      if (!previous) return;
      const record = library.documents.find(item => item.id === library.activeId);
      if (record && sameScoreContent(previous, record)) return;
      if (audioSession) stop();
      if (midiInput) midiInput.reset('sync-document-changed');
      pendingSpan = null; spanStartId = null;
      if (!record) {
        history = null; screen = 'library'; selectedPartId = null; selectedMeasureId = null; selectedEventId = null; cursorIndex = 0;
        return;
      }
      const score = savedScore(record);
      history = new core.History(score);
      const part = score.parts.find(item => item.id === selectedPartId) || score.parts[0];
      const measure = part.measures.find(item => item.id === selectedMeasureId) || part.measures[0];
      selectedPartId = part.id; selectedMeasureId = measure.id;
      if (!measure.events.some(event => event.id === selectedEventId)) selectedEventId = null;
      cursorIndex = Math.max(0, Math.min(cursorIndex, measure.events.length));
      input.staff = Math.min(part.staves, Math.max(1, input.staff));
      screen = 'editor';
    }

    function mergedSyncLibrary(base, local, remote) {
      const result = sync.mergeLibraries(base, local, remote);
      const merged = result.merged;
      for (const conflict of result.conflicts) {
        if (conflict.kind === 'document') {
          for (const [side, item] of [['本机', conflict.local], ['同步', conflict.remote]]) {
            if (!item) continue;
            const copy = clone(item);
            copy.id = makeId('conflict');
            copy.title = String(copy.title || '未命名乐谱').slice(0, 70) + '（' + side + '冲突副本）';
            merged.documents.push(copy);
          }
        } else if (conflict.kind === 'folder') {
          for (const [side, item] of [['本机', conflict.local], ['同步', conflict.remote]]) {
            if (item) merged.folders.push({ id: makeId('conflict-folder'), name: String(item.name || '文件夹').slice(0, 70) + '（' + side + '冲突）' });
          }
        }
      }
      return { library: merged, conflicts: result.conflicts };
    }

    async function syncNow(provider) {
      provider = provider || configuredSyncProvider;
      if (!sync || typeof sync.parseSnapshot !== 'function' || typeof sync.createSnapshot !== 'function' || typeof sync.mergeLibraries !== 'function') throw new Error('同步功能不可用。');
      if (!provider || typeof provider.load !== 'function' || typeof provider.save !== 'function') throw new Error('同步服务未配置。');
      if (syncInFlight || syncSettingsInFlight) throw syncBusyError();
      syncInFlight = true;
      try {
        const commitLocally = async () => {
          try {
            await save();
            if (pendingSyncCommit) throw new Error('此设备尚未确认同步基线写入。');
          }
          catch (error) {
            renderRoot();
            const failure = new Error('NAS 已更新，但本机保存或同步基线确认失败：' + String(error && error.message || error) + '。请重试保存或同步。');
            failure.code = error && error.code === 'SYNC_BASE_SAVE_FAILED' ? 'SYNC_BASE_SAVE_FAILED' : 'SYNC_LOCAL_SAVE_FAILED';
            throw failure;
          }
        };
        // A failed local commit retains its ACK only in memory. Retry the
        // native save before using that ACK as a baseline for another merge.
        if (pendingSyncCommit) await commitLocally();
        const targetKey = typeof provider.syncKey === 'string' && provider.syncKey ? provider.syncKey : null;
        const baseText = targetKey ? syncBases[targetKey] || null : syncBaseText;
        const baseSnapshot = baseText ? sync.parseSnapshot(baseText) : null;
        const baseRevision = baseSnapshot ? baseSnapshot.revision : 0;
        const startRevision = libraryRevision;
        const local = syncLibrarySnapshot();
        const startHistory = history, startActiveId = library.activeId;
        const localChanged = () => libraryRevision !== startRevision || history !== startHistory || library.activeId !== startActiveId;
        const remoteResult = await provider.load();
        if (localChanged()) {
          const error = new Error('曲库在读取 NAS 时发生了修改，请重新同步。');
          error.code = 'SYNC_LOCAL_CHANGED';
          throw error;
        }
        const remote = remoteResult && remoteResult.snapshot !== null && remoteResult.snapshot !== undefined ? sync.parseSnapshot(remoteResult.snapshot) : null;
        const base = baseSnapshot ? baseSnapshot.library : emptyLibrary();
        const merged = remote ? mergedSyncLibrary(base, local, remote.library) : { library: local, conflicts: [] };
        keepActiveLocalConflict(merged.library, merged.conflicts);
        const nextRevision = Math.max(baseRevision, remote ? remote.revision : 0) + 1;
        const mergedLibrary = cleanLibrary(merged.library, core);
        const nextText = sync.createSnapshot(mergedLibrary, { revision: nextRevision });
        const saved = await provider.save(nextText, remoteResult && remoteResult.etag !== undefined ? remoteResult.etag : null);
        if (!saved || saved.saved !== true) throw new Error('NAS 尚未确认上传完成，请重新同步。');
        const changedDuringUpload = localChanged();
        let acceptedLibrary = mergedLibrary;
        const conflicts = merged.conflicts.slice();
        if (changedDuringUpload) {
          const latestLocal = syncLibrarySnapshot();
          const replayed = mergedSyncLibrary(local, latestLocal, mergedLibrary);
          keepActiveLocalConflict(replayed.library, replayed.conflicts);
          // A device's current selection is a local UI choice while rebasing.
          replayed.library.activeId = replayed.library.documents.some(item => item.id === latestLocal.activeId) ? latestLocal.activeId : null;
          acceptedLibrary = cleanLibrary(replayed.library, core);
          conflicts.push(...replayed.conflicts);
        }
        adoptSyncLibrary(acceptedLibrary);
        const commitRevision = libraryRevision, commitHistory = history, commitActiveId = library.activeId;
        pendingSyncCommit = { text: nextText, targetKey, minimumRevision: persistRevision + 1 };
        setStatus('NAS 已上传，正在确认此设备的本地保存…');
        await commitLocally();
        const changedDuringLocalSave = libraryRevision !== commitRevision || history !== commitHistory || library.activeId !== commitActiveId;
        renderRoot();
        setStatus(changedDuringUpload || changedDuringLocalSave ? 'NAS 已保存本次同步；期间的新修改已保留在本机，请再次同步。' : (conflicts.length ? '同步完成，发现 ' + conflicts.length + ' 处冲突；本机与同步版本已分别保留为副本。' : '云端同步完成。'));
        return { library: clone(library), conflicts, revision: nextRevision, etag: saved && saved.etag !== undefined ? saved.etag : null };
      } finally { syncInFlight = false; }
    }

    function attachSourceImage(sourceImage) {
      if (!history) throw new Error('请先打开一份乐谱。');
      const score = execute({ type: 'source-image', sourceImage }, sourceImage ? '已关联原谱图片；该附件保存在本地，并随 JSON 备份和曲库同步。' : '已移除原谱图片。');
      if (score) { originalZoom = 1; if (!sourceImage) originalView = false; renderRoot(); }
      return score;
    }
    function toggleOriginalView() {
      if (!activeScore() || !activeScore().sourceImage) { setStatus('当前乐谱没有关联的原谱图片；可在设置中关联 PNG / JPEG 图片。'); return false; }
      const oldPaper = rootElement && rootElement.querySelector('.paper-scroll');
      if (oldPaper) originalPaperPosition[originalView ? 'original' : 'editor'] = { top: oldPaper.scrollTop || 0, left: oldPaper.scrollLeft || 0 };
      originalView = !originalView; renderRoot();
      const nextPaper = rootElement && rootElement.querySelector('.paper-scroll'), position = originalPaperPosition[originalView ? 'original' : 'editor'];
      if (nextPaper) { nextPaper.scrollTop = position.top; nextPaper.scrollLeft = position.left; }
      return originalView;
    }
    function adoptRecognition(result, source, sourceImage) {
      if (!result || result.ok !== true || !Array.isArray(result.events) || result.events.length === 0) throw new Error('没有识别到可编辑音符，请换一张更清晰的谱图或更干净的单旋律录音。');
      const score = createDocument('piano', { empty: true });
      const title = source === '图片' ? '图片识谱结果' : '音频识谱结果';
      history.execute({ type: 'metadata', patch: { title } });
      const partId = score.parts[0].id;
      let measures = history.score.parts[0].measures.slice();
      let measureIndex = 0, used = 0;
      const capacity = core.toNumber(core.measureDuration(score.time));
      for (const sourceEvent of result.events) {
        const event = clone(sourceEvent);
        event.id = makeId('recognized');
        const staffCount = Number.isSafeInteger(score.parts[0].staves) ? score.parts[0].staves : 1;
        event.staff = Number.isSafeInteger(event.staff) && event.staff >= 1 && event.staff <= staffCount ? event.staff : 1;
        event.voice = 1;
        const length = core.toNumber(core.durationOf(event));
        if (used > 0 && used + length > capacity + 1e-8) { measureIndex++; used = 0; }
        while (measureIndex >= measures.length) {
          history.execute({ type: 'add-measure', measureId: measures[measures.length - 1].id, position: 'after' });
          measures = history.score.parts[0].measures.slice();
        }
        const currentMeasure = history.score.parts[0].measures[measureIndex];
        history.execute({ type: 'insert', partId, measureId: currentMeasure.id, index: currentMeasure.events.length, event });
        used += length;
      }
      if (sourceImage) history.execute({ type: 'source-image', sourceImage });
      requestSave(); renderRoot();
      const certainty = Number.isFinite(result.confidence) ? Math.round(result.confidence * 100) + '%' : '未提供';
      setStatus(source + '识别完成：' + result.events.length + ' 个音符，整体可信度 ' + certainty + '；请在编辑器中校对。');
      return { score: history.score, recognition: result };
    }
    async function recognizeImage(image) {
      if (!recognition || typeof recognition.recognizeImage !== 'function') throw new Error('图片识谱不可用。');
      const sourceImage = image && image.sourceImage;
      if (sourceImage !== undefined) { const errors = core.validateSourceImage(sourceImage); if (errors.length) throw new Error(errors[0]); }
      return adoptRecognition(await recognition.recognizeImage(image), '图片', sourceImage);
    }
    async function recognizeAudioWav(bytes) {
      if (!recognition || typeof recognition.recognizeAudioWav !== 'function') throw new Error('音频识谱不可用。');
      const bpm = activeScore() ? activeScore().bpm : 80;
      return adoptRecognition(await recognition.recognizeAudioWav(bytes, { bpm }), '音频');
    }
    function bytesBase64(data) {
      let binary = '';
      if (typeof data === 'string') data = new TextEncoder().encode(data);
      for (let i = 0; i < data.length; i++) binary += String.fromCharCode(data[i]);
      if (typeof btoa === 'function') return btoa(binary);
      if (typeof Buffer !== 'undefined') return Buffer.from(binary, 'binary').toString('base64');
      throw new Error('此环境无法打包导出文件。');
    }
    async function download(record) {
      if (hasNativeBridge()) {
        const data = record.data && typeof record.data.arrayBuffer === 'function' ? new Uint8Array(await record.data.arrayBuffer()) : record.data;
        return bridge('share', { name: record.name, mime: record.mime, base64: bytesBase64(data) });
      }
      if (!docObject || !win || !win.URL || !win.Blob) throw new Error('此环境无法下载文件。');
      const blob = new win.Blob([record.data], { type: record.mime }); const url = win.URL.createObjectURL(blob);
      const link = docObject.createElement('a'); link.href = url; link.download = record.name; link.hidden = true; docObject.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => win.URL.revokeObjectURL(url), 1000); return Promise.resolve(true);
    }
    function hasNativeBridge() {
      return !!(deps.native && (typeof deps.native.pick === 'function' || typeof deps.native.share === 'function' || typeof deps.native.call === 'function')) || !!(win && win.webkit && win.webkit.messageHandlers && win.webkit.messageHandlers.score);
    }
    function chooseImport(inputFile) {
      if (!hasNativeBridge()) { inputFile.click(); return Promise.resolve(null); }
      return bridge('pick', {}).then(file => {
        if (!file || typeof file.name !== 'string' || typeof file.base64 !== 'string') throw new Error('没有读取到所选文件。');
        const raw = typeof atob === 'function' ? atob(file.base64) : (typeof Buffer !== 'undefined' ? Buffer.from(file.base64, 'base64').toString('binary') : '');
        if (!raw) throw new Error('无法读取所选文件。');
        if (raw.length > 16 * 1024 * 1024) throw new Error('导入文件不能超过 16 MB。');
        const bytes = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        return importData(file.name, bytes);
      }).catch(error => { setStatus('导入失败：' + error.message); return null; });
    }
    function exportPDF() {
      const score = activeScore(); if (!score) return Promise.reject(new Error('请先打开一份乐谱。'));
      const image = render();
      if (hasNativeBridge()) return bridge('pdf', { svg: image.svg, width: image.width, height: image.height, title: score.title || 'ScoreLab' });
      if (!win || !win.open) return Promise.reject(new Error('此环境没有 PDF 打印服务。'));
      const preview = win.open('', '_blank');
      if (!preview) return Promise.reject(new Error('浏览器阻止了打印窗口，请允许弹出窗口后重试。'));
      preview.document.open(); preview.document.write('<!doctype html><meta charset="utf-8"><title></title><style>@page{size:A4;margin:12mm}body{margin:0}svg{width:100%;height:auto}</style>' + image.svg);
      preview.document.close(); preview.document.title = score.title || 'ScoreLab';
      setTimeout(() => { preview.focus(); preview.print(); }, 250);
      return Promise.resolve(true);
    }
    function importData(name, data) {
      name = String(name || 'import').slice(0, 180);
      let score;
      const lower = name.toLocaleLowerCase();
      if (lower.endsWith('.mid') || lower.endsWith('.midi')) score = core.importMIDI(data instanceof Uint8Array ? data : new Uint8Array(data));
      else {
        const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
        score = lower.endsWith('.xml') || lower.endsWith('.musicxml') || /<\s*score-partwise\b/i.test(text) ? core.importMusicXML(text) : core.deserialize(text);
      }
      if (midiInput) midiInput.reset('document-changed');
      library.documents.push(Object.assign(score, { folderId: folderFilter || null, updatedAt: new Date().toISOString() }));
      library.activeId = score.id; history = new core.History(score); selectedPartId = score.parts[0].id;
      selectedMeasureId = score.parts[0].measures[0].id; selectedEventId = null; cursorIndex = 0; screen = 'editor';
      requestSave(); renderRoot(); setStatus(name + ' 已导入。'); return history.score;
    }
    function play() {
      if (audioSession) stop();
      try {
        const timeline = core.buildTimeline(activeScore());
        audioSession = audio.playTimeline(timeline, { AudioContext: win && (win.AudioContext || win.webkitAudioContext), onEnded: () => { audioSession = null; setStatus('播放结束。'); } });
        setStatus('正在播放。'); return audioSession;
      } catch (error) { setStatus(error.message); throw error; }
    }
    function stop() { if (audioSession) { audioSession.stop(); audioSession = null; } bridge('stop', {}).catch(() => {}); setStatus('播放已停止。'); }
    function save() {
      updateRecord(); library.activeId = history ? history.score.id : library.activeId;
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      return persist(stagePersist());
    }

    function element(tag, className, text) {
      const el = docObject.createElement(tag);
      if (className) el.className = className;
      if (text !== undefined && text !== null) el.textContent = String(text);
      return el;
    }
    function button(parent, label, action, options) {
      options = options || {};
      const el = element('button', options.className || 'button', label);
      el.type = 'button'; el.setAttribute('aria-label', options.aria || label);
      if (options.title) el.title = options.title;
      if (options.pressed !== undefined) el.setAttribute('aria-pressed', String(options.pressed));
      if (options.disabled) el.disabled = true;
      el.addEventListener('click', action);
      parent.appendChild(el); return el;
    }
    function labeledField(parent, label, type, value, change, options) {
      options = options || {};
      const wrap = element('label', 'field'); const caption = element('span', 'field-label', label); wrap.appendChild(caption);
      const control = element(type === 'select' ? 'select' : 'input', 'field-control');
      if (type !== 'select') control.type = type || 'text';
      if (value !== undefined && value !== null) control.value = String(value);
      if (options.min !== undefined) control.min = options.min;
      if (options.max !== undefined) control.max = options.max;
      if (options.step !== undefined) control.step = options.step;
      if (options.placeholder) control.placeholder = options.placeholder;
      if (options.options) for (const [v, name] of options.options) { const option = element('option', '', name); option.value = v; control.appendChild(option); }
      if (options.aria) control.setAttribute('aria-label', options.aria);
      if (change) control.addEventListener(options.event || 'change', () => change(control.value, control));
      wrap.appendChild(control); parent.appendChild(wrap); return control;
    }
    function setValueOnChange(control, callback) { control.addEventListener('change', () => callback(control.value, control)); }
    function renderStatus(box, restart) {
      if (persistError) {
        if (box.getAttribute('data-save-error') !== persistError) {
          box.textContent = persistError; box.setAttribute('data-save-error', persistError);
          const retry = button(box, '重试保存', () => save().catch(() => {}), { className: 'persistence-retry', aria: '重试保存' });
          retry.setAttribute('data-save-retry', ''); retry.style.marginLeft = '8px';
        }
        box.classList.add('is-visible'); box.style.animation = 'none'; box.style.opacity = '1'; box.style.pointerEvents = 'auto';
        return;
      }
      box.setAttribute('data-save-error', ''); box.textContent = statusText;
      box.style.animation = ''; box.style.opacity = ''; box.style.pointerEvents = '';
      if (restart) { box.classList.remove('is-visible'); void box.offsetWidth; box.classList.add('is-visible'); }
      else box.classList.toggle('is-visible', Date.now() - statusUpdatedAt < 2400);
    }
    function statusBox(parent) { const box = element('div', 'status-line'); box.setAttribute('data-status', ''); box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); renderStatus(box); parent.appendChild(box); return box; }
    function shellHeader(title, extras) {
      const header = element('header', 'topbar');
      const brand = element('div', 'brand'); const mark = element('span', 'brand-mark', 'S'); mark.setAttribute('aria-hidden', 'true');
      const word = element('div', 'brand-word'); word.append(element('strong', '', 'ScoreLab'), element('span', '', '离线乐谱工作室'));
      brand.append(mark, word); header.appendChild(brand);
      if (title) header.appendChild(element('div', 'topbar-title', title));
      if (extras) header.appendChild(extras);
      rootElement.appendChild(header); return header;
    }
    function iconMarkup(markup, width, height) {
      if (!markup) return '';
      return markup.replace('<svg ', '<svg width="' + (width || 32) + '" height="' + (height || width || 32) + '" ');
    }
    function visualEntryFor(label, category) {
      if (!visuals || typeof visuals.getPanel !== 'function') return null;
      const entries = visuals.getPanel(category) || [];
      const text = String(label || '');
      const normalized = text.replace(/[^\p{L}\p{N}]+/gu, '').toLocaleLowerCase();
      const aliases = {
        '附点': 'dotted', '全休止': 'rests', '二分休止': 'rests', '四分休止': 'rests', '八分休止': 'rests',
        '插入音符': 'quarter', '插入休止符': 'rests', '和弦音': 'chord', '键盘输入': 'quarter',
        '高音谱号': 'treble', '低音谱号': 'bass', '括号分组': 'group', '表情术语': 'expression', '速度术语': 'tempoText',
        '临时记号': 'accidentals', '奏法': 'hand', '渐弱线': 'dimLine', '渐强线': 'crescLine', '取消当前连线': 'slurLine',
        '清除当前连线': 'slurLine', '清除指法': 'hand', '清除本段': 'text', '下一音符': 'quarter', '普通音符数量': 'tuplet'
      };
      const alias = Object.keys(aliases).find(key => text.includes(key));
      if (alias) {
        const found = entries.find(entry => entry.id === aliases[alias]);
        if (found) return found;
      }
      return entries.find(entry => {
        const candidate = String(entry.label || '').replace(/[^\p{L}\p{N}]+/gu, '').toLocaleLowerCase();
        return candidate && (candidate === normalized || candidate.includes(normalized) || normalized.includes(candidate));
      }) || null;
    }
    function applyVisualGlyph(control, label, category) {
      const entry = visualEntryFor(label, category);
      if (!entry || !visuals || typeof visuals.glyph !== 'function') return false;
      const markup = visuals.glyph(entry);
      if (!markup) return false;
      control.innerHTML = iconMarkup(markup, 36, 36);
      control.dataset.visual = '';
      control.dataset.visualId = entry.id;
      return true;
    }
    function applyNavIcon(control, name, caption) {
      if (!visuals || typeof visuals.navIcon !== 'function') return false;
      const markup = visuals.navIcon(name);
      if (!markup) return false;
      control.innerHTML = iconMarkup(markup, name === 'notation' ? 34 : 28, name === 'notation' ? 28 : 28);
      control.dataset.nav = name;
      if (caption) {
        const text = element('span', 'visual-caption', caption);
        control.appendChild(text);
      }
      return true;
    }
    function applyCursorIcon(control, name) {
      if (!visuals || typeof visuals.cursorIcon !== 'function') return false;
      const markup = visuals.cursorIcon(name);
      if (!markup) return false;
      control.innerHTML = iconMarkup(markup, 30, 30);
      return true;
    }
    function showEditorDialog(title, content) {
      const overlay = element('div', 'editor-dialog-backdrop');
      const dialog = element('section', 'editor-dialog');
      dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', title);
      const heading = element('div', 'editor-dialog-heading');
      heading.appendChild(element('h2', '', title));
      const close = () => overlay.remove();
      button(heading, '关闭', close, { className: 'editor-dialog-close', aria: '关闭' + title });
      dialog.appendChild(heading);
      content(dialog, close);
      overlay.appendChild(dialog); rootElement.appendChild(overlay);
      overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
      overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
      return dialog;
    }
    function editValues(title, fields, apply) {
      return showEditorDialog(title, (dialog, close) => {
        const controls = {};
        for (const field of fields) controls[field.key] = labeledField(dialog, field.label, field.type || 'text', field.value, null, field);
        button(dialog, '确定', async () => {
          try {
            const values = {}; for (const field of fields) values[field.key] = controls[field.key].value;
            await apply(values); close();
          } catch (error) { setStatus(error.message); }
        }, { className: 'button button-primary editor-dialog-apply' });
      });
    }
    function openPageSettings() {
      const page = activeScore().page;
      return editValues('纸张与版式', [
        {key:'paper',label:'纸张',type:'select',value:page.paper,options:['A4','A3','Letter'].map(value=>[value,value])},
        {key:'orientation',label:'方向',type:'select',value:page.orientation,options:[['portrait','纵向'],['landscape','横向']]},
        {key:'measuresPerSystem',label:'每行小节数',type:'number',value:page.measuresPerSystem,min:1,max:16,step:1},
        {key:'staffScale',label:'谱表缩放',type:'number',value:page.staffScale,min:0.4,max:3,step:0.1},
        {key:'lyricSize',label:'歌词字号',type:'number',value:page.lyricSize,min:6,max:48,step:1}
      ], values => {
        const changed = {paper:values.paper,orientation:values.orientation,measuresPerSystem:Number(values.measuresPerSystem),staffScale:Number(values.staffScale),lyricSize:Number(values.lyricSize)};
        if (!updateMetadata({page:changed})) throw new Error(statusText || '版式参数无效。');
      });
    }
    async function openMIDISettings() {
      const devices = await getMIDIDevices();
      const state = midiInput.getState();
      return editValues('MIDI 输入', [
        {key:'device',label:'输入设备',type:'select',value:state.connectedId || 'none',options:[['none','断开输入']].concat(devices.map(device=>[device.id,device.name]))},
        {key:'channel',label:'MIDI 通道',type:'select',value:String(state.channel),options:[['0','全部通道']].concat(Array.from({length:16},(_,index)=>[String(index+1),'通道 '+(index+1)]))}
      ], async values => {
        if (values.device === 'none') await disconnectMIDI();
        else await connectMIDI(values.device, Number(values.channel));
      });
    }
    function openSettings() {
      return showEditorDialog('乐谱设置', (dialog, close) => {
        button(dialog, '纸张与版式', () => { close(); openPageSettings(); }, {className:'export-item',aria:'纸张与版式'});
        button(dialog, '谱号、调号、拍号与速度', () => { close(); setPanel('谱/调拍/速'); }, {className:'export-item'});
        button(dialog, 'MIDI 输入', async () => {
          try { await openMIDISettings(); close(); }
          catch (error) { setStatus('MIDI 设备读取失败：' + error.message); }
        }, {className:'export-item',aria:'MIDI 输入'});
        const sourceInput = createSourceImageInput(dialog);
        button(dialog, '关联原谱图片', () => sourceInput.click(), {className:'export-item',aria:'关联原谱图片'});
        dialog.appendChild(element('p', 'original-source-note', 'PNG / JPEG 在设备内生成压缩预览；最多 2 MiB、400 万像素、单边 4096 像素。预览可能缩小，不替代原始文件。'));
        if (activeScore().sourceImage) button(dialog, '移除原谱图片', () => { close(); attachSourceImage(null); }, {className:'export-item',aria:'移除原谱图片'});
      });
    }
    function createImportInput(parent) {
      const inputFile = element('input', 'visually-hidden'); inputFile.type = 'file';
      inputFile.accept = '.json,.xml,.musicxml,.mid,.midi,application/json,application/xml,audio/midi';
      inputFile.setAttribute('aria-label', '导入 JSON、MusicXML 或 MIDI 乐谱');
      inputFile.addEventListener('change', async () => {
        const file = inputFile.files && inputFile.files[0]; if (!file) return;
        try { if (file.size > 16 * 1024 * 1024) throw new Error('导入文件不能超过 16 MB。'); const bytes = new Uint8Array(await file.arrayBuffer()); importData(file.name, bytes); }
        catch (error) { setStatus('导入失败：' + error.message); }
        inputFile.value = '';
      });
      parent.appendChild(inputFile); return inputFile;
    }
    async function readImageFile(file) {
      if (!file || !['image/png', 'image/jpeg'].includes(file.type) || !Number.isFinite(file.size) || file.size <= 0 || file.size > 16 * 1024 * 1024) throw new Error('请选择不超过 16 MiB 的 PNG / JPEG 图片。');
      if (typeof file.arrayBuffer !== 'function') throw new Error('当前环境无法读取图片文件。');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const png = bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((value, at) => bytes[at] === value);
      const jpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      if (!(file.type === 'image/png' ? png : jpeg)) throw new Error('图片实际格式与 PNG / JPEG 文件类型不一致。');
      return new Promise((resolve, reject) => {
        if (!win || !win.Image || !docObject || !docObject.createElement) return reject(new Error('当前环境无法读取图片。'));
        const url = win.URL && win.URL.createObjectURL ? win.URL.createObjectURL(file) : null; if (!url) return reject(new Error('当前环境无法读取图片。'));
        const release = () => { if (win.URL.revokeObjectURL) win.URL.revokeObjectURL(url); };
        const image = new win.Image(); image.onload = () => {
          try {
            const naturalWidth = image.naturalWidth || image.width, naturalHeight = image.naturalHeight || image.height;
            if (!Number.isSafeInteger(naturalWidth) || !Number.isSafeInteger(naturalHeight) || naturalWidth < 1 || naturalHeight < 1 || naturalWidth > 16384 || naturalHeight > 16384 || naturalWidth * naturalHeight > 64000000) throw new Error('原图片尺寸过大或无效，请先缩小至单边 16384 像素、6400 万像素以内。');
            let scale = Math.min(1, 4096 / naturalWidth, 4096 / naturalHeight, Math.sqrt(4000000 / (naturalWidth * naturalHeight)));
            const canvas = docObject.createElement('canvas'); const context = canvas.getContext('2d', { willReadFrequently: true });
            if (!context || typeof canvas.toDataURL !== 'function') throw new Error('当前环境无法生成离线原谱预览。');
            let sourceImage;
            for (let attempt = 0; attempt < 10; attempt++) {
              canvas.width = Math.max(1, Math.floor(naturalWidth * scale)); canvas.height = Math.max(1, Math.floor(naturalHeight * scale));
              context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
              sourceImage = { mime: 'image/jpeg', width: canvas.width, height: canvas.height, dataUrl: canvas.toDataURL('image/jpeg', 0.86) };
              if (sourceImage.dataUrl.length <= 23 + 4 * Math.ceil((2 * 1024 * 1024) / 3)) break;
              scale *= 0.75;
            }
            const errors = core.validateSourceImage(sourceImage); if (errors.length) throw new Error(errors[0]);
            const width = canvas.width, height = canvas.height, rgba = context.getImageData(0, 0, width, height).data, gray = new Uint8Array(width * height);
            for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = Math.round(rgba[p] * .299 + rgba[p + 1] * .587 + rgba[p + 2] * .114);
            resolve({ width, height, data: gray, sourceImage });
          } catch (error) { reject(error); }
          finally { release(); }
        }; image.onerror = () => { release(); reject(new Error('无法解码这张图片。')); }; image.src = url;
      });
    }
    function createSourceImageInput(parent) {
      const sourceInput = element('input', 'visually-hidden'); sourceInput.type = 'file'; sourceInput.accept = '.png,.jpg,.jpeg,image/png,image/jpeg'; sourceInput.setAttribute('aria-label', '选择要关联的原谱图片');
      sourceInput.addEventListener('change', async () => {
        const file = sourceInput.files && sourceInput.files[0]; sourceInput.value = ''; if (!file) return;
        const targetId = activeScore() && activeScore().id;
        try {
          const image = await readImageFile(file);
          if (!targetId || !activeScore() || activeScore().id !== targetId) { setStatus('已取消关联：解码期间当前乐谱已改变，请重新选择原谱图片。'); return; }
          attachSourceImage(image.sourceImage);
        }
        catch (error) { setStatus('关联原谱失败：' + error.message); }
      });
      parent.appendChild(sourceInput); return sourceInput;
    }
    function createFeatureInputs(parent) {
      const imageInput = element('input', 'visually-hidden'); imageInput.type = 'file'; imageInput.accept = '.png,.jpg,.jpeg,image/png,image/jpeg'; imageInput.setAttribute('aria-label', '选择乐谱图片进行识谱');
      const audioInput = element('input', 'visually-hidden'); audioInput.type = 'file'; audioInput.accept = '.wav,.mp3,.m4a,.aac,.caf,audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/aac,audio/*'; audioInput.setAttribute('aria-label', '选择音频进行转谱');
      const syncInput = element('input', 'visually-hidden'); syncInput.type = 'file'; syncInput.accept = '.scoresync.json,application/vnd.scorelab.sync+json,application/json'; syncInput.setAttribute('aria-label', '选择同步文件');
      imageInput.addEventListener('change', async () => { const file = imageInput.files && imageInput.files[0]; imageInput.value = ''; if (!file) return; try { setStatus('正在分析乐谱图片…'); await recognizeImage(await readImageFile(file)); } catch (error) { setStatus('图片识谱失败：' + error.message); } });
      audioInput.addEventListener('change', async () => {
        const file = audioInput.files && audioInput.files[0]; audioInput.value = ''; if (!file) return;
        try {
          if (!audioImport || typeof audioImport.decodeFile !== 'function' || !recognition || typeof recognition.encodePcmWav !== 'function') throw new Error('当前环境没有可用的音频解码器。');
          setStatus('正在分析音频…');
          const bytes = await audioImport.decodeFile(file, { AudioContext: win && win.AudioContext, webkitAudioContext: win && win.webkitAudioContext }, recognition.encodePcmWav);
          await recognizeAudioWav(bytes);
        } catch (error) { setStatus('音频转谱失败：' + error.message); }
      });
      syncInput.addEventListener('change', async () => { const file = syncInput.files && syncInput.files[0]; syncInput.value = ''; if (!file) return; try { if (file.size > 16 * 1024 * 1024) throw new Error('同步文件不能超过 16 MB。'); await mergeSyncSnapshot(await file.text()); } catch (error) { setStatus('同步文件导入失败：' + error.message); } });
      parent.append(imageInput, audioInput, syncInput); return { imageInput, audioInput, syncInput };
    }
    function featureButton(parent, label, input, options) { return button(parent, label, () => input.click(), Object.assign({ className: 'button button-outline' }, options || {})); }
    function renderLibrary() {
      const confirmRemoval = (title, message, remove) => showEditorDialog(title, (dialog, close) => {
        dialog.appendChild(element('p', '', message));
        button(dialog, '取消', close, { className: 'button button-light' });
        button(dialog, '确认删除', () => {
          try { remove(); close(); setStatus('已删除。'); } catch (error) { setStatus(error.message); }
        }, { className: 'button button-primary', aria: '确认' + title });
      });
      const manageFolders = () => showEditorDialog('管理文件夹', (dialog, close) => {
        if (!library.folders.length) { dialog.appendChild(element('p', '', '请先创建文件夹。')); return; }
        const actions = element('div', 'editor-category-options');
        for (const item of library.folders) {
          button(actions, '重命名：' + item.name, () => {
            close(); editValues('重命名文件夹', [{ key: 'name', label: '文件夹名称', value: item.name }], values => renameFolder(item.id, values.name));
          }, { className: 'export-item', aria: '重命名文件夹 ' + item.name });
          button(actions, '删除：' + item.name, () => {
            const count = library.documents.filter(record => record.folderId === item.id).length;
            close(); confirmRemoval('删除文件夹', '删除“' + item.name + '”？其中 ' + count + ' 份乐谱将保留在未分类中。', () => deleteFolder(item.id));
          }, { className: 'export-item', aria: '删除文件夹 ' + item.name });
        }
        dialog.appendChild(actions);
      });
      const controls = element('div', 'header-actions');
      button(controls, '导入乐谱', () => { const inputFile = rootElement.querySelector('input[type=file]'); if (inputFile) chooseImport(inputFile); }, { className: 'button button-light' });
      shellHeader('我的曲库', controls);
      const main = element('main', 'library-page');
      const intro = element('section', 'library-intro');
      intro.append(element('p', 'eyebrow', 'LOCAL SCORE LIBRARY'), element('h1', '', '把灵感写成乐谱'), element('p', 'intro-copy', '你的曲谱保存在此设备。无需登录，离线也能继续创作。'));
      main.appendChild(intro);
      const createPanel = element('section', 'create-panel');
      const createCopy = element('div', 'create-copy'); createCopy.append(element('h2', '', '新建乐谱'), element('p', '', '从乐器与谱种模板开始。'));
      const templateSelect = element('select', 'template-select'); templateSelect.setAttribute('aria-label', '选择乐谱模板');
      for (const template of core.TEMPLATES) { const option = element('option', '', template.name); option.value = template.id; templateSelect.appendChild(option); }
      templateSelect.value = 'piano';
      const createButton = element('button', 'button button-primary create-button', '＋ 新建'); createButton.type = 'button'; createButton.addEventListener('click', () => createDocument(templateSelect.value));
      createPanel.append(createCopy, templateSelect, createButton); main.appendChild(createPanel);
      const featurePanel = element('section', 'feature-panel');
      const featureCopy = element('div', 'feature-copy'); featureCopy.append(element('h2', '', '把现有素材变成乐谱'), element('p', '', '图片识谱适合清晰的单页五线谱；音频可选 WAV 或系统可解码的 MP3、M4A、AAC、CAF，当前只估算稳定的单旋律音符，结果可继续编辑。'));
      const featureActions = element('div', 'feature-actions'); const inputs = createFeatureInputs(main);
      featureButton(featureActions, '图片识谱', inputs.imageInput); featureButton(featureActions, '音频转谱', inputs.audioInput);
      button(featureActions, '导入同步文件', () => inputs.syncInput.click(), { className: 'button button-outline' });
      button(featureActions, '导出同步文件', async () => { try { await download(exportSyncSnapshot()); setStatus('同步文件已导出，可保存到 iCloud Drive 或其他云盘。'); } catch (error) { setStatus(error.message); } }, { className: 'button button-outline' });
      featurePanel.append(featureCopy, featureActions); main.appendChild(featurePanel);

      const nasPanel = element('details', 'nas-sync-panel');
      const nasSummary = element('summary', 'button button-outline', nativeSyncConfig && nativeSyncConfig.configured ? 'NAS 已配置 · 同步设置' : '设置 NAS 同步');
      nasPanel.appendChild(nasSummary);
      const nasForm = element('div', 'nas-sync-form');
      const endpointLabel = element('label', 'field-label', 'WebDAV HTTPS 地址');
      const endpointInput = element('input', 'nas-sync-input'); endpointInput.type = 'url'; endpointInput.placeholder = 'https://nas.example:5006/dav/ScoreLab.json'; endpointInput.autocomplete = 'url'; endpointInput.value = nativeSyncConfig ? nativeSyncConfig.endpoint : ''; endpointLabel.appendChild(endpointInput);
      const usernameLabel = element('label', 'field-label', 'NAS 用户名');
      const usernameInput = element('input', 'nas-sync-input'); usernameInput.type = 'text'; usernameInput.autocomplete = 'username'; usernameInput.maxLength = 256; usernameInput.value = nativeSyncConfig ? nativeSyncConfig.username : ''; usernameLabel.appendChild(usernameInput);
      const passwordLabel = element('label', 'field-label', 'NAS 密码（保存在 iOS 钥匙串）');
      const passwordInput = element('input', 'nas-sync-input'); passwordInput.type = 'password'; passwordInput.autocomplete = 'new-password'; passwordInput.maxLength = 1024; passwordInput.placeholder = nativeSyncConfig && nativeSyncConfig.configured ? '已保存；留空以使用现有密码' : '输入 NAS 密码'; passwordLabel.appendChild(passwordInput);
      const nasActions = element('div', 'nas-sync-actions');
      button(nasActions, '保存并同步', async () => { try { setStatus('正在连接 NAS 并同步…'); await saveNativeSyncSettings({ endpoint: endpointInput.value, username: usernameInput.value, password: passwordInput.value }); passwordInput.value = ''; nasPanel.open = false; } catch (error) { setStatus('NAS 同步失败：' + error.message); } }, { className: 'button button-primary' });
      button(nasActions, '立即同步', async () => { try { if (!nativeSyncConfig || !nativeSyncConfig.configured) throw new Error('请先保存 NAS 地址、用户名和密码。'); setStatus('正在同步 NAS…'); await syncNow(nativeSyncProvider()); nasPanel.open = false; } catch (error) { setStatus('NAS 同步失败：' + error.message); } }, { className: 'button button-outline', disabled: !(nativeSyncConfig && nativeSyncConfig.configured) });
      if (nativeSyncConfig && nativeSyncConfig.configured) button(nasActions, '清除配置', async () => { try { await clearNativeSyncSettings(); } catch (error) { setStatus('清除 NAS 配置失败：' + error.message); } }, { className: 'button button-light' });
      nasForm.append(endpointLabel, usernameLabel, passwordLabel, nasActions);
      nasForm.appendChild(element('p', 'nas-sync-note', 'NAS 凭据由 iOS 原生组件安全保存。请使用已启用 HTTPS 的 WebDAV 地址和独立账户。'));
      nasPanel.appendChild(nasForm); main.appendChild(nasPanel);

      const libraryTools = element('section', 'library-tools');
      const search = element('input', 'search-input'); search.type = 'search'; search.placeholder = '搜索标题、作曲者或声部'; search.setAttribute('aria-label', '搜索曲库');
      const folder = element('select', 'folder-select'); folder.setAttribute('aria-label', '筛选文件夹');
      const opts = [['', '全部文件夹'], ['__loose', '未分类']].concat(library.folders.map(f => [f.id, f.name]), [['__manage_folders', '管理文件夹…']]);
      for (const [value, name] of opts) { const option = element('option', '', name); option.value = value; folder.appendChild(option); }
      folder.value = folderFilter === null ? '' : folderFilter;
      const folderCreate = element('div', 'folder-create'); const folderName = element('input', 'folder-input'); folderName.type = 'text'; folderName.maxLength = 80; folderName.placeholder = '文件夹名称'; folderName.setAttribute('aria-label', '新文件夹名称');
      const addFolder = element('button', 'button button-outline', '＋ 文件夹'); addFolder.type = 'button'; addFolder.addEventListener('click', () => { try { folderFilter = createFolder(folderName.value); renderRoot(); } catch (error) { setStatus(error.message); } });
      folderCreate.append(folderName, addFolder); libraryTools.append(search, folder, folderCreate); main.appendChild(libraryTools);
      const listHeading = element('div', 'section-heading'); listHeading.append(element('h2', '', '最近乐谱'), element('span', 'muted-copy', library.documents.length + ' 份')); main.appendChild(listHeading);
      const cards = element('div', 'score-grid'); main.appendChild(cards);
      const redrawCards = () => {
        cards.replaceChildren();
        const q = search.value.trim().toLocaleLowerCase();
        const wanted = folder.value === '__loose' ? '__loose' : folder.value;
        const rows = library.documents.filter(item => (wanted === '__loose' ? !item.folderId : !wanted || item.folderId === wanted) && (!q || [item.title,item.subtitle,item.composer,item.lyricist,...item.parts.flatMap(p=>[p.name,p.instrument])].some(v => String(v || '').toLocaleLowerCase().includes(q)))).sort((a,b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        if (!rows.length) cards.appendChild(element('div', 'empty-state', library.documents.length ? '没有找到符合条件的乐谱。' : '曲库还是空的，从上方选择一个模板开始吧。'));
        for (const item of rows) {
          const card = element('article', 'score-card'); const open = element('button', 'score-card-open'); open.type = 'button'; open.setAttribute('aria-label', '打开 ' + item.title);
          const cover = element('div', 'score-cover'); cover.append(element('span', 'cover-clef', '𝄞'), element('span', 'cover-staff', '━━━━━━━━━━━━\n━━━━━━━━━━━━\n━━━━━━━━━━━━'));
          const name = element('strong', 'score-title', item.title || '未命名乐谱');
          const detail = element('span', 'score-detail', item.parts.map(p=>p.name).join(' · ') + '　·　' + item.parts[0].measures.length + ' 小节');
          const folderNameValue = library.folders.find(f => f.id === item.folderId)?.name || '未分类';
          const updated = element('span', 'score-updated', folderNameValue);
          open.append(cover, name, detail, updated); open.addEventListener('click', () => openDocument(item.id)); card.appendChild(open);
          const move = element('select', 'card-folder'); move.setAttribute('aria-label', '管理乐谱 ' + item.title); move.title = '重命名、复制、删除或移动到文件夹';
          for (const [value, label] of [['', '未分类 / 操作…'], ['__rename', '重命名乐谱'], ['__duplicate', '复制乐谱'], ['__delete', '删除乐谱'], ...library.folders.map(f => [f.id, '移动到：' + f.name])]) { const option = element('option', '', label); option.value = value; move.appendChild(option); }
          move.value = item.folderId || '';
          setValueOnChange(move, value => {
            move.value = item.folderId || '';
            try {
              if (value === '__rename') editValues('重命名乐谱', [{ key: 'name', label: '乐谱名称', value: item.title }], values => renameDocument(item.id, values.name));
              else if (value === '__duplicate') { const copy = duplicateDocument(item.id); setStatus('已复制乐谱：' + copy.title); }
              else if (value === '__delete') confirmRemoval('删除乐谱', '删除“' + (item.title || '未命名乐谱') + '”？删除后无法撤销。', () => deleteDocument(item.id));
              else moveDocument(item.id, value);
            } catch (error) { setStatus(error.message); }
          });
          card.appendChild(move); cards.appendChild(card);
        }
      };
      search.addEventListener('input', redrawCards); folder.addEventListener('change', () => {
        if (folder.value === '__manage_folders') { folder.value = folderFilter || ''; manageFolders(); }
        else { folderFilter = folder.value === '__loose' ? '__loose' : folder.value; redrawCards(); }
      }); redrawCards();
      const note = element('aside', 'capability-note'); note.append(element('span', 'note-icon', '✦'), element('p', '', '图片识谱和单旋律音频转谱在本机完成。WAV 可直接读取；MP3、M4A、AAC、CAF 需要系统音频解码器支持。同步文件可放入 iCloud Drive 或其他云盘跨设备合并；MP3 导出在设备本地编码。'));
      main.appendChild(note); const fileInput = createImportInput(main); fileInput.style.display = 'none'; rootElement.appendChild(main); statusBox(rootElement);
    }
    function renderEditor() {
      const score = activeScore(); if (!score) { screen = 'library'; renderLibrary(); return; }
      const topActions = element('div', 'header-actions');
      const backButton = button(topActions, '返回曲库', closeEditor, { className: 'button button-light editor-back-button', aria: '返回曲库' });
      applyNavIcon(backButton, 'back');
      button(topActions, '撤销', undo, { className: 'button button-light icon-button desktop-editor-action', aria: '撤销', disabled: !history.canUndo }).textContent = '↶';
      button(topActions, '重做', redo, { className: 'button button-light icon-button desktop-editor-action', aria: '重做', disabled: !history.canRedo }).textContent = '↷';
      const playButton = button(topActions, '▶ 播放', () => { try { if (audioSession) stop(); else play(); } catch (_) {} }, { className: 'button button-primary editor-play-button', aria: '播放' });
      applyNavIcon(playButton, 'play');
      button(topActions, '■ 停止', stop, { className: 'button button-light desktop-editor-action', aria: '停止' });
      const exportWrap = element('details', 'export-menu'); const summary = element('summary', 'button button-light', '导出'); exportWrap.appendChild(summary);
      const exportItems = element('div', 'export-items');
      for (const [label, format] of [['JSON 备份','json'],['SVG 矢量图','svg'],['PDF 打印 / 分享','pdf'],['MusicXML','musicxml'],['MIDI','midi'],['WAV 音频','wav'],['视频（WebM/MP4）','video'],['MP3 音频','mp3'],['同步文件','sync']]) {
        button(exportItems, label, async () => {
          try {
            if (format === 'pdf') await exportPDF();
            else if (format === 'video') {
              if (!media || typeof media.exportVideo !== 'function') throw new Error('视频编码器不可用。');
              const image = render(); const record = await media.exportVideo(image.svg, core.buildTimeline(activeScore()), { env: win || {}, title: activeScore().title }); await download(record);
            } else { const record = exportFile(format); await download(record); }
            setStatus(label + ' 已准备好。');
          } catch (error) { setStatus(error.message); }
        }, { className: 'export-item' });
      }
      exportWrap.appendChild(exportItems); exportWrap.classList.add('desktop-editor-action'); topActions.appendChild(exportWrap);
      const showOriginal = originalView && !!score.sourceImage;
      const originalButton = button(topActions, showOriginal ? '编辑谱' : '原谱', toggleOriginalView, { className: 'button button-light mobile-editor-button', aria: '原谱视图', pressed: showOriginal });
      applyNavIcon(originalButton, 'original', showOriginal ? '编辑谱' : '原谱');
      const notationButton = button(topActions, '五线\n简', () => {
        const part = activeScore().parts.find(p => p.id === selectedPartId) || activeScore().parts[0];
        setNotation(part.notation === 'jianpu' ? 'stave' : 'jianpu', part.id);
      }, { className: 'button button-light mobile-editor-button', aria: '切换五线谱和简谱' });
      applyNavIcon(notationButton, 'notation');
      const transposeButton = button(topActions, '移调', () => transpose(1, selectedPartId), { className: 'button button-light mobile-editor-button', aria: '升高一个半音' });
      applyNavIcon(transposeButton, 'transpose', '移调');
      const settingsButton = button(topActions, '⚙', openSettings, { className: 'button button-light mobile-editor-button', aria: '设置' });
      applyNavIcon(settingsButton, 'settings');
      const shareButton = button(topActions, '↗', () => showEditorDialog('分享和导出', (dialog) => {
        const items = element('div', 'editor-export-options');
        for (const source of exportItems.children) {
          button(items, source.textContent, () => source.click(), { className: 'export-item' });
        }
        dialog.appendChild(items);
      }), { className: 'button button-light mobile-editor-button', aria: '分享和导出' });
      applyNavIcon(shareButton, 'share');
      const header = shellHeader('乐谱编辑', topActions); header.classList.add('editor-topbar');
      const main = element('main', 'editor-page');
      const meta = element('section', 'metadata-card'); meta.setAttribute('aria-label', '乐谱信息');
      const title = labeledField(meta, '乐谱名称', 'text', score.title, v => updateMetadata({ title: v }), { placeholder: '输入乐谱名' }); title.classList.add('title-input');
      labeledField(meta, '副标题', 'text', score.subtitle, v => updateMetadata({ subtitle: v }), { placeholder: '输入副标题' });
      labeledField(meta, '作曲者', 'text', score.composer, v => updateMetadata({ composer: v }), { placeholder: '输入作曲者' });
      labeledField(meta, '作词者', 'text', score.lyricist, v => updateMetadata({ lyricist: v }), { placeholder: '输入作词者' });
      main.appendChild(meta);
      const scoreTools = element('section', 'score-toolbar');
      const notationSelect = labeledField(scoreTools, '谱种', 'select', (score.parts.find(p=>p.id===selectedPartId)||score.parts[0]).notation, v => setNotation(v, selectedPartId), { options: [['stave','五线谱'],['jianpu','简谱'],['tab4','四线谱'],['tab6','六线谱'],['percussion','鼓谱']] });
      const partSelect = labeledField(scoreTools, '声部', 'select', selectedPartId, v => { selectedPartId = v; selectedMeasureId = (activeScore().parts.find(p=>p.id===v)||activeScore().parts[0]).measures[0].id; selectedEventId = null; renderRoot(); }, { options: score.parts.map(p=>[p.id,p.name]) });
      const staffSelect = labeledField(scoreTools, '谱表', 'select', input.staff, v => { setInput({ staff: Number(v) }); }, { options: Array.from({length:(score.parts.find(p=>p.id===selectedPartId)||score.parts[0]).staves},(_,i)=>[String(i+1),'第 '+(i+1)+' 行']) });
      const voiceSelect = labeledField(scoreTools, '声部号', 'select', input.voice, v => { setInput({ voice: Number(v) }); }, { options: Array.from({length:4},(_,i)=>[String(i+1),'声部 '+(i+1)]) });
      const stepper = element('div', 'transpose-control'); stepper.appendChild(element('span', '', '移调'));
      button(stepper, '−', () => transpose(-1, selectedPartId), { className: 'step-button', aria: '向下移调一个半音' });
      button(stepper, '+', () => transpose(1, selectedPartId), { className: 'step-button', aria: '向上移调一个半音' }); scoreTools.appendChild(stepper);
      button(scoreTools, '＋ 声部', addPart, { className: 'button button-outline' }); main.appendChild(scoreTools);

      const paperWrap = element('section', 'paper-wrap'); const paperToolbar = element('div', 'paper-caption');
      paperToolbar.append(element('span', 'paper-label', '乐谱预览'), element('span', 'paper-hint', '点选音符后可编辑；点击小节空白处移动光标'));
      const scroll = element('div', 'paper-scroll'); const paper = element('div', 'score-paper');
      if (showOriginal) {
        scroll.classList.add('original-scroll'); scroll.setAttribute('aria-label', '原谱图片，可滚动查看');
        const controls = element('div', 'original-controls'); controls.setAttribute('aria-label', '原谱缩放');
        const zoom = amount => { originalZoom = Math.min(4, Math.max(0.25, Math.round((originalZoom + amount) * 100) / 100)); renderRoot(); };
        button(controls, '−', () => zoom(-0.25), { className:'button button-light', aria:'缩小原谱', disabled:originalZoom <= 0.25 });
        controls.appendChild(element('span', 'original-zoom-value', Math.round(originalZoom * 100) + '%'));
        button(controls, '+', () => zoom(0.25), { className:'button button-light', aria:'放大原谱', disabled:originalZoom >= 4 });
        button(controls, '适合宽度', () => { originalZoom = 1; renderRoot(); }, { className:'button button-light', aria:'原谱适合宽度' });
        button(controls, '返回编辑谱', toggleOriginalView, { className:'button button-light', aria:'返回编辑谱' });
        const originalPaper = element('div', 'original-paper'); originalPaper.style.width = Math.round(originalZoom * 100) + '%';
        const image = element('img', 'original-source-image'); image.setAttribute('src', score.sourceImage.dataUrl); image.setAttribute('alt', '此乐谱关联的原谱图片'); image.setAttribute('draggable', 'false');
        originalPaper.appendChild(image); scroll.append(controls, originalPaper);
      } else {
      if (referenceDemo) paper.appendChild(element('span', 'score-watermark', '来音制谱app'));
      const svgBox = element('div', 'score-svg'); const rendered = render({ editorLayout: true, hideTimeSignature: referenceDemo, showVerseNumbers: referenceDemo }); svgBox.innerHTML = rendered.svg;
      svgBox.addEventListener('click', ev => {
        const eventGroup = ev.target.closest && ev.target.closest('[data-event]');
        if (eventGroup) { selectEvent(eventGroup.getAttribute('data-event')); return; }
        const measureGroup = ev.target.closest && ev.target.closest('[data-measure]');
        if (measureGroup) selectMeasure(measureGroup.getAttribute('data-measure'));
      });
      paper.append(meta, svgBox); scroll.appendChild(paper); paperWrap.append(paperToolbar, scroll); main.appendChild(paperWrap);
      }
      if (showOriginal) { paperWrap.append(paperToolbar, scroll); main.appendChild(paperWrap); }

      const editor = element('section', 'editor-dock');
      const tabs = element('nav', 'category-tabs'); tabs.setAttribute('aria-label', '编辑工具类别');
      const keyboardTab = button(tabs, '音符', () => { panel = '音符'; keyboardVisible = false; renderRoot(); }, { className: 'category-tab keyboard-tab' + (panel === '音符' ? ' active' : ''), aria: '音符和键盘', pressed: panel === '音符' });
      keyboardTab.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M6 9h1m4 0h1m4 0h1M6 13h1m4 0h1m4 0h1M6 16h11"/></svg>';
      keyboardTab.dataset.visual = 'keyboard';
      const categoryScroll = element('div', 'category-scroll');
      for (const category of CATEGORIES.filter(value => value !== '音符')) {
        const displayCategory = visuals && Array.isArray(visuals.categories)
          ? visuals.categories.find(label => visuals.panelKey(label) === category) || category
          : category;
        button(categoryScroll, displayCategory, () => setPanel(category), { className: 'category-tab' + (panel === category ? ' active' : ''), pressed: panel === category, aria: category });
      }
      tabs.appendChild(categoryScroll);
      const voiceButton = button(tabs, String(input.voice) + '\n声部', () => editValues('选择声部', [
        { key: 'part', label: '乐器声部', type: 'select', value: selectedPartId, options: score.parts.map(part => [part.id, part.name]) },
        { key: 'voice', label: '声部', type: 'select', value: input.voice, options: [1,2,3,4].map(value => [String(value), '声部 ' + value]) },
        { key: 'staff', label: '谱表', type: 'select', value: input.staff, options: [1,2].map(value => [String(value), value === 1 ? '高音谱表' : '低音谱表']) }
      ], values => {
        selectedPartId = values.part;
        selectedMeasureId = activeScore().parts.find(part => part.id === selectedPartId).measures[0].id;
        const staves = activeScore().parts.find(part => part.id === selectedPartId).staves;
        selectedEventId = null; setInput({ voice: Number(values.voice), staff: Math.min(staves, Math.max(1, Number(values.staff))) });
      }), { className: 'voice', aria: '选择声部' });
      voiceButton.innerHTML = '<svg class="voice-note" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 2v14a5 5 0 1 1-2-4V2z" fill="currentColor"/></svg><strong>' + input.voice + '</strong><small>声部</small><span class="voice-chevron" aria-hidden="true"></span>';
      editor.appendChild(tabs);
      const toolArea = element('div', 'tool-area'); const toolHeader = element('div', 'tool-heading');
      toolHeader.append(element('strong', '', panel), element('span', '', '选择工具后，再点击音符或小节进行编辑')); toolArea.appendChild(toolHeader);
      const grid = element('div', 'symbol-grid'); toolArea.appendChild(grid);
      const visualLabel = label => {
        const exact = {
          '● 附点': '●', '＋ 插入音符': '＋', '插入休止符': '休', '和弦音＋': '和', '三连音': '3', '键盘输入': '⌨',
          '高音谱号': '𝄞', '低音谱号': '𝄢', '括号分组': '⟦', '双小节线': '║', '终止小节线': '▌', '反复开始': '𝄆', '反复结束': '𝄇',
          '折返换行': '↵', '应用和弦名称': '和', '移除和弦音': '−', '清除当前连线': '清', '取消当前连线': '×', '清除指法': '清',
          '清除本段': '清', '下一音符': '→', '＋ 新段落': '＋', '－ 删除此段': '−', '文本': '文', '表情术语': '表', '速度术语': '速'
        };
        if (exact[label]) return exact[label];
        const first = String(label).trim().split(/\s+/)[0];
        if (/^[𝅝𝅗𝅥𝅘𝅥𝅘𝅥𝅮𝅘𝅥𝅯𝅘𝅥𝅰𝄻𝄼𝄽𝄾♩♪♬●＋−<>↑↓→←↶↷]/u.test(first)) return first;
        return label.length > 6 ? label.slice(0, 5) : label;
      };
      const tool = (label, action, title) => {
        const control = button(grid, label, action, { className: 'symbol-button', title, aria: title || label });
        control.dataset.visual = visualLabel(label);
        applyVisualGlyph(control, label, panel);
        return control;
      };
      const setDuration = (duration) => { setInput({ duration, dots: 0, tuplet: null }); setStatus('输入时值：' + duration + ' 分音符。'); };
      const measureAction = (patch, message) => { if (!selectedMeasureId) { setStatus('请先选择一个小节。'); return; } const result = execute({ type: 'update-measure', measureId: selectedMeasureId, patch }, message); renderRoot(); return result; };
      if (panel === '音符') {
        for (const [d,label] of [[1,'𝅝 全音符'],[2,'𝅗𝅥 二分音符'],[4,'♩ 四分音符'],[8,'♪ 八分音符'],[16,'♬ 十六分音符'],[32,'𝅘𝅥𝅯 三十二分音符'],[64,'𝅘𝅥𝅰 六十四分音符']]) tool(label, () => setDuration(d), '选择' + label.split(' ')[1] + '时值');
        tool('● 附点', () => { setInput({ dots: input.dots ? 0 : 1 }); setStatus(input.dots ? '已取消附点。' : '下一音符使用附点时值。'); });
        tool('𝄻 全休止', () => { setDuration(1); insertRest(); }); tool('𝄼 二分休止', () => { setDuration(2); insertRest(); }); tool('𝄽 四分休止', () => { setDuration(4); insertRest(); }); tool('𝄾 八分休止', () => { setDuration(8); insertRest(); });
        tool('＋ 插入音符', insertNote); tool('插入休止符', insertRest); tool('和弦音＋', () => addChordTone(4), '添加大三度和弦音');
        tool('三连音', () => { setInput({ tuplet: { actual: 3, normal: 2 } }); setStatus('后续音符按 3:2 三连音输入。'); });
        tool('键盘输入', () => { keyboardVisible = !keyboardVisible; renderRoot(); }, '显示或隐藏钢琴键盘');
      } else if (panel === '谱/调拍/速') {
        labeledField(grid, '调号（五度数）', 'number', activeScore().key, v => updateMetadata({ key: Number(v) }), { min: -7, max: 7, step: 1, aria: '调号五度数' });
        const beats = labeledField(grid, '拍号分子', 'number', activeScore().time.beats, v => updateMetadata({ time: Object.assign({}, activeScore().time, { beats: Number(v) }) }), { min: 1, max: 32, step: 1 });
        labeledField(grid, '拍号分母', 'select', activeScore().time.beatType, v => updateMetadata({ time: Object.assign({}, activeScore().time, { beatType: Number(v) }) }), { options: [1,2,4,8,16,32,64].map(n=>[String(n),String(n)]) });
        labeledField(grid, '速度 BPM', 'number', activeScore().bpm, v => updateMetadata({ bpm: Number(v) }), { min: 20, max: 400, step: 1 });
        tool('高音谱号', () => { const p=activeScore().parts.find(x=>x.id===selectedPartId); execute({ type:'update-part',partId:p.id,patch:{clef:'treble'}},'已设置高音谱号。'); renderRoot(); });
        tool('低音谱号', () => { const p=activeScore().parts.find(x=>x.id===selectedPartId); execute({ type:'update-part',partId:p.id,patch:{clef:'bass'}},'已设置低音谱号。'); renderRoot(); });
        for (const term of ['accel.','accel. a tempo','rit.','rit. a tempo']) tool(term, () => selectedPatch({ text: term, articulations: [term] }));
        for (const text of ['表情术语','速度术语','文本']) tool(text, () => { const content = win && win.prompt ? win.prompt('输入' + text) : ''; if (content) selectedPatch({ text: content }); });
        tool('括号分组', () => setStatus('谱表分组显示由当前谱面排版决定。'));
      } else if (panel === '小节') {
        tool('＋ 前插小节', () => addMeasure('before')); tool('＋ 后插小节', () => addMeasure('after')); tool('⌫ 删除小节', deleteMeasure);
        tool('双小节线', () => measureAction({ barline: 'double' }, '小节线已更改。')); tool('终止小节线', () => measureAction({ barline: 'final' }, '小节线已更改。'));
        tool('反复开始', () => { const m=currentMeasure().measure; measureAction({ repeatStart: !m.repeatStart }, '反复记号已更新。'); });
        tool('反复结束', () => { const m=currentMeasure().measure; measureAction({ repeatEnd: !m.repeatEnd }, '反复记号已更新。'); });
        tool('折返换行', () => measureAction({ breakBefore: true }, '已设置新系统。'));
        labeledField(grid,'反复次数','number',currentMeasure().measure.repeatCount,v=>measureAction({ repeatCount:Number(v) },'反复次数已更新。'),{min:2,max:16,step:1});
        labeledField(grid,'结尾编号','text',currentMeasure().measure.ending,v=>measureAction({ ending:v },'结尾编号已更新。'),{placeholder:'例如 1 或 1,2'});
        for (const text of ['D.C.','D.C. al Fine','D.C. al Coda','D.S.','D.S. al Fine','D.S. al Coda','To Coda','Coda','Segno','Fine']) tool(text, () => { if (!selectedEventId) { setStatus('点选音符后添加文字标记。'); return; } selectedPatch({ text }); });
      } else if (panel === '和弦') {
        const chordInput = labeledField(grid, '和弦名称', 'text', '', null, { placeholder: '例如 Cmaj7', aria: '和弦名称' });
        tool('应用和弦名称', () => selectedPatch({ chord: chordInput.value }));
        for (const [name, interval] of [['大三度',4],['小三度',3],['纯五度',7],['小七度',10],['大七度',11]]) tool('＋ ' + name, () => addChordTone(interval));
        tool('移除和弦音', () => { const f=findEvent(selectedEventId); if (!f || f.event.pitches.length<2) return setStatus('该音符没有可移除的和弦音。'); selectedPatch({ pitches:f.event.pitches.slice(0,-1) }); });
      } else if (panel === '线') {
        for (const [name,type] of [['延音线','tie'],['连音线','slur'],['踏板线','pedal'],['渐强线','crescendo'],['渐弱线','diminuendo'],['八度线 8va','ottava'],['滑音线','glissando']]) tool(name, () => beginSpan(type));
        tool('取消当前连线', () => { pendingSpan=null;spanStartId=null;setStatus('已取消连线。'); });
      } else if (panel === '歌词') {
        const lyric = labeledField(grid, '歌词文字', 'text', '', null, { placeholder: '输入此音符的歌词', aria: '歌词文字' });
        tool('添加到第 ' + (selectedVerse+1) + ' 段', () => addLyric(lyric.value)); tool('＋ 新段落', addLyricVerse); tool('－ 删除此段', removeLyricVerse);
        tool('下一音符', () => moveSelection(1), '移动到下一个音符输入歌词'); tool('清除本段', () => addLyric(''));
        grid.appendChild(element('p','panel-help','每个音符可保存多段歌词；选择一个音符并输入对应文字。'));
      } else if (panel === '指法') {
        for (const fingering of ['1','2','3','4','5','L.H.','R.H.']) tool(fingering, () => selectedPatch({ fingering }));
        tool('清除指法', () => selectedPatch({ fingering: '' }));
      } else if (panel === '临时记号') {
        for (const [symbol,alter] of [['♯',1],['♭',-1],['𝄪',2],['𝄫',-2],['♮',0]]) tool(symbol, () => setAccidental(alter), '设置临时记号 ' + symbol);
      } else if (panel === '装饰音') {
        for (const ornament of ['trill','turn','inverted-turn','mordent','prall','acciaccatura','appoggiatura']) tool(({trill:'tr',turn:'回音', 'inverted-turn':'逆回音',mordent:'波音',prall:'短波音',acciaccatura:'短倚音',appoggiatura:'倚音'})[ornament], () => toggleArrayValue('ornaments', ornament), ornament);
      } else if (panel === '奏法') {
        for (const [label,value] of [['断奏 ·','staccato'],['stacc.','stacc.'],['保持音 —','tenuto'],['重音 >','accent'],['强重音 ^','marcato'],['琶音 〽','arpeggiate'],['向上琶音 ↑','arpeggio-up'],['向下琶音 ↓','arpeggio-down'],['pizz.','pizzicato'],['arco','arco'],['泛音 ○','harmonic'],['呼吸 𝄐','breath'],['颤音 ~','tremolo'],['con sord.','con sordino']]) tool(label, () => toggleArrayValue('articulations', value), value);
      } else if (panel === '力度') {
        for (const level of ['ppp','pp','p','mp','mf','f','ff','fff','fp','sf','sfz','rfz']) tool(level, () => setDynamic(level));
        for (const [label,type] of [['渐弱线 >','diminuendo'],['渐强线 <','crescendo']]) tool(label, () => beginSpan(type));
        tool('dim.', () => setDynamic('dim.')); tool('cresc.', () => setDynamic('cresc.'));
      } else if (panel === '连音符') {
        for (let n=2;n<=15;n++) tool(String(n), () => { setInput({ tuplet:{ actual:n, normal:n===2?3:2 } }); setStatus('已选择 '+n+':'+(n===2?3:2)+' 连音组，后续音符采用该时值。'); });
        labeledField(grid,'普通音符数量','select',input.tuplet ? input.tuplet.normal : 2,v=>setInput({tuplet:{actual:input.tuplet?input.tuplet.actual:3,normal:Number(v)}}),{options:[[2,'2'],[3,'3'],[4,'4'],[5,'5']]});
      }
      // Palette order is a UI contract. Bind each photographed symbol to its
      // command by identifier rather than reusing the old text-button order.
      const referencePanel = visuals && visuals.getPanel(panel);
      if (referencePanel) {
        const palette = element('div', 'symbol-grid reference-symbol-grid');
        const selected = () => findEvent(selectedEventId);
        const changeDuration = duration => {
          if (!selected()) keyboardVisible = true;
          setInput({ duration, dots: 0, tuplet: null });
          if (selected()) selectedPatch({ duration, dots: 0, tuplet: null });
        };
        const textDialog = (title, patchKey, value) => editValues(title, [{ key: 'text', label: title, value: value || '' }], values => patchKey === 'lyrics' ? addLyric(values.text) : selectedPatch({ [patchKey || 'text']: values.text }));
        const partPatch = patch => { const part = currentMeasure().part; execute({ type: 'update-part', partId: part.id, patch }); renderRoot(); };
        const simpleNumber = (title, value, min, max, apply) => editValues(title, [{ key: 'number', label: title, type: 'number', value, min, max, step: 1 }], values => {
          const number = Number(values.number); if (!Number.isFinite(number) || number < min || number > max) throw new Error(title + '需在 ' + min + ' 至 ' + max + ' 之间。'); apply(number);
        });
        const optionsDialog = () => showEditorDialog(panel + '设置', dialog => dialog.appendChild(grid));
        const toggleEvent = (field, value) => toggleArrayValue(field, value);
        const markText = text => { if (!selected()) return setStatus('请先点选音符，再添加记号。'); return selectedPatch({ text }); };
        const activate = entry => {
          const id = entry.id;
          if (panel === '音符') {
            const durations = { whole:1, half:2, quarter:4, eighth:8, sixteenth:16, thirtysecond:32, sixtyfourth:64 };
            if (durations[id]) return changeDuration(durations[id]);
            if (id === 'triplet') return setPanel('连音符');
            if (id === 'dynamics') return setPanel('力度');
            if (id === 'ornament') return setPanel('装饰音');
            if (id === 'accidentals') return setPanel('临时记号');
            if (id === 'hand' || id === 'accent') return setPanel('奏法');
            if (id === 'tie') return beginSpan('tie');
            if (id === 'slur') return beginSpan('slur');
            if (id === 'vibrato') return toggleEvent('articulations', 'arpeggiate');
            if (id === 'dotted') { const target=selected(); return target ? selectedPatch({ dots: target.event.dots ? 0 : 1 }) : setInput({ dots: input.dots ? 0 : 1 }); }
            if (id === 'chord') return setPanel('和弦');
            if (id === 'rests') return editValues('插入休止符', [{ key:'duration', label:'时值', type:'select', value:input.duration, options:[1,2,4,8,16,32,64].map(n=>[String(n), n===1?'全休止符':n+'分休止符']) }], values => { setInput({duration:Number(values.duration),dots:0});insertRest(); });
            if (id === 'move') return editValues('移动音符', [
              {key:'midi',label:'音高 MIDI',type:'number',value:selected()?selected().event.pitches[0]?.midi:input.midi,min:0,max:127},
              {key:'staff',label:'谱表',type:'select',value:input.staff,options:Array.from({length:currentMeasure().part.staves},(_,i)=>[String(i+1),'谱表 '+(i+1)])}
            ], values => { if (selected()) selectedPatch({pitches:[core.midiToPitch(Number(values.midi))],staff:Number(values.staff)});else setInput({midi:Number(values.midi),staff:Number(values.staff)}); });
            if (id === 'flagDown' || id === 'beamedPair' || id === 'beamRun') return editValues('音符与连桁', [{key:'duration',label:'时值',type:'select',value:input.duration,options:[4,8,16,32,64].map(n=>[String(n),n+'分音符'])}],values=>changeDuration(Number(values.duration)));
            if (id === 'more') return showEditorDialog('更多符号', dialog => { const list=element('div','editor-category-options'); for(const category of CATEGORIES.filter(c=>c!=='音符')) button(list,category,()=>setPanel(category),{className:'export-item'});dialog.appendChild(list); });
          }
          if (panel === '谱/调拍/速') {
            if (id === 'key') return simpleNumber('调号（五度数）', score.key, -7, 7, key => updateMetadata({key}));
            if (id === 'tempo') return simpleNumber('速度 BPM', score.bpm, 20, 400, bpm => updateMetadata({bpm}));
            if (id === 'meter') return editValues('拍号', [{key:'beats',label:'拍号分子',type:'number',value:score.time.beats,min:1,max:32},{key:'beatType',label:'拍号分母',type:'select',value:score.time.beatType,options:[1,2,4,8,16,32,64].map(n=>[String(n),String(n)])}], values=>updateMetadata({time:{beats:Number(values.beats),beatType:Number(values.beatType)}}));
            if (id === 'treble' || id === 'bass') return editValues('谱号', [{key:'clef',label:'谱号',type:'select',value:currentMeasure().part.clef,options:[['treble','高音谱号'],['bass','低音谱号'],['alto','中音谱号'],['tenor','次中音谱号']]}],values=>partPatch({clef:values.clef}));
            if (id === 'group') return simpleNumber('谱表数量',currentMeasure().part.staves,1,4,staves=>partPatch({staves}));
            const terms={accel:'accel.',accelTempo:'accel. a tempo',rit:'rit.',ritTempo:'rit. a tempo'};
            if (terms[id]) return markText(terms[id]);
            return textDialog(entry.label,'text',selected()?.event.text);
          }
          if (panel === '小节') {
            if (id === 'measureInsertBefore') return addMeasure('before');
            if (id === 'measureInsertAfter') return addMeasure('after');
            if (id === 'measureDelete') return deleteMeasure();
            if (id === 'doubleBar' || id === 'finalBar') return measureAction({barline:id==='doubleBar'?'double':'final'},'小节线已更新。');
            if (id === 'repeatStart') return measureAction({repeatStart:!currentMeasure().measure.repeatStart},'反复记号已更新。');
            if (id === 'repeatEnd') return measureAction({repeatEnd:!currentMeasure().measure.repeatEnd},'反复记号已更新。');
            if (id === 'repeatBoth') return measureAction({repeatStart:true,repeatEnd:true},'双向反复已设置。');
            if (id === 'endingFirst' || id === 'endingSecond') return measureAction({ending:id==='endingFirst'?'1':'2'},'结尾编号已更新。');
            if (id === 'lineBreak') return measureAction({breakBefore:!currentMeasure().measure.breakBefore},'换行设置已更新。');
            if (id === 'upbeat') return editValues('弱起小节', [{key:'beats',label:'弱起拍数（0 表示取消）',value:'1',placeholder:'例如 1、0.5 或 1/2'}], values => {
              const raw=String(values.beats).trim(),ratio=/^(\d+)\s*\/\s*([1-9]\d*)$/.exec(raw);
              let numerator,denominator;
              if(ratio){numerator=Number(ratio[1]);denominator=Number(ratio[2]);}
              else if(/^\d+(?:\.\d{1,6})?$/.test(raw)){
                const decimals=(raw.split('.')[1]||'').length;denominator=Math.pow(10,decimals);numerator=Math.round(Number(raw)*denominator);
              }else throw new Error('请输入正拍数、小数或分数，0 可取消弱起。');
              if(!Number.isSafeInteger(numerator)||!Number.isSafeInteger(denominator)||denominator<1)throw new Error('弱起拍数超出范围。');
              const context=currentMeasure(),time=core.effectiveTime(context.score,context.part.id,context.measure.id);
              const duration=numerator===0?null:core.fraction(numerator*4,denominator*time.beatType);
              if(!execute({type:'set-pickup',measureId:context.measure.id,duration},duration?'弱起小节已更新。':'已恢复完整小节。'))throw new Error(statusText);
              renderRoot();
            });
            if (id === 'multiRest') return simpleNumber('连续休止小节数',2,1,32,count=>{
              const context=currentMeasure(),index=context.part.measures.indexOf(context.measure);
              const position=context.score.parts.every(part=>!part.measures[index].pickup&&part.measures[index].events.every(event=>event.type==='rest'))?'at':'after';
              const result=execute({type:'insert-rest-measures',measureId:context.measure.id,count,position},'多小节休止已插入。');
              if(!result)throw new Error(statusText);
              const part=result.parts.find(part=>part.id===context.part.id);
              selectedMeasureId=part.measures[index+(position==='at'?0:1)].id;selectedEventId=null;cursorIndex=0;renderRoot();
            });
            if (['dc','dcFine','dcCoda','ds','dsFine','dsCoda','toCodaSign','toCoda','coda','segno','fine'].includes(id)) {
              const result=execute({type:'set-navigation',measureId:currentMeasure().measure.id,mark:id},'导航记号已更新。');
              renderRoot();return result;
            }
            return setStatus('此小节工具尚未实现。');
          }
          if (panel === '装饰音') {
            const ornaments={turn:'turn',invertedTurn:'inverted-turn',trill:'trill',mordent:'mordent',invertedMordent:'inverted-mordent',longMordent:'long-mordent',mordentVariant:'prall'};
            if(ornaments[id])return toggleEvent('ornaments',ornaments[id]);
            return selectedPatch({grace:id==='gracePair'?'acciaccatura':'appoggiatura'});
          }
          if (panel === '奏法') {
            const articulations={staccato:'staccato',staccText:'stacc.',arcDot:'detached-legato',marcato:'marcato',accentMark:'accent',tenuto:'tenuto',marcatoCaret:'staccatissimo',waveVertical:'arpeggiate',waveUp:'arpeggio-up',waveDown:'arpeggio-down',slurTwo:'legato',slurThree:'legato',pedal:'pedal',pizz:'pizzicato',arco:'arco',openCircle:'harmonic',waveShort:'tremolo',waveLong:'tremolo',conSord:'con sordino',breath:'breath',arpeggioBracket:'arpeggiate',crossMark:'stopped',endingBar:'fermata'};
            return toggleEvent('articulations',articulations[id]);
          }
          if (panel === '临时记号') return setAccidental(({sharp:1,flat:-1,doubleSharp:2,doubleFlat:-2,natural:0})[id]);
          if (panel === '指法') return selectedPatch({fingering:({LH:'L.H.',RH:'R.H.'})[id]||id});
          if (panel === '力度') {
            if(id==='dimLine'||id==='crescLine')return beginSpan(id==='dimLine'?'diminuendo':'crescendo');
            return setDynamic(id==='dim'?'dim.':id==='cresc'?'cresc.':id);
          }
          if (panel === '连音符') { const actual=Number(id);return setInput({tuplet:{actual,normal:actual===2?3:2}}); }
          if (panel === '和弦') {
            if(id==='add')return addChordTone(4);
            if(id==='remove'){const target=selected();if(target&&target.event.pitches.length>1)return selectedPatch({pitches:target.event.pitches.slice(0,-1)});return setStatus('请先选择含多个音高的和弦。');}
            return textDialog('和弦名称','chord',id);
          }
          if (panel === '歌词') {
            if(id==='addVerse')return addLyricVerse();
            selectedVerse=Number(id.slice(5))-1;
            return textDialog('第 '+(selectedVerse+1)+' 段歌词','lyrics',selected()?.event.lyrics[selectedVerse]||'');
          }
          if (panel === '线') {
            const spans={Ped:'pedal','8va':'ottava','8vb':'ottava','15ma':'ottava','15mb':'ottava','22ma':'ottava','22mb':'ottava',tieLine:'tie',slurLine:'slur',dimLine:'diminuendo',crescLine:'crescendo',gliss:'glissando'};
            if(spans[id])return beginSpan(spans[id], spans[id] === 'ottava' ? id : '');
            return markText(({dimText:'dim.',crescText:'cresc.',accelLine:'accel.',ritLine:'rit.',vibratoLine:'tr'})[id]||entry.label);
          }
          return optionsDialog();
        };
        for (const entry of referencePanel) {
          const control=button(palette,entry.label,()=>activate(entry),{className:'symbol-button',aria:entry.label,title:entry.label});
          control.dataset.visualId=entry.id;control.innerHTML=iconMarkup(visuals.glyph(entry),36,36);
          if(entry.id==='more')control.classList.add('more-symbol');
          if(entry.corner){const corner=element('span','symbol-corner');corner.setAttribute('aria-hidden','true');corner.innerHTML=entry.corner==='move'?'<svg viewBox="0 0 16 16"><path d="M8 1v14M1 8h14M8 1 5 4m3-3 3 3M8 15l-3-3m3 3 3-3M1 8l3-3M1 8l3 3m11-3-3-3m3 3-3 3"/></svg>':'<svg viewBox="0 0 16 12"><path d="M1 6h14M1 6l3-3M1 6l3 3m11-3-3-3m3 3-3 3"/></svg>';control.appendChild(corner);}
        }
        toolArea.replaceChildren(toolHeader,palette);
      }
      editor.appendChild(toolArea);
      const noteEntry = element('div', 'note-entry');
      const pitchGroup = element('div', 'pitch-entry'); pitchGroup.append(element('span','entry-label','输入音高'));
      button(pitchGroup,'− 半音',()=>setInput({midi:input.midi-1}),{className:'step-button',aria:'降低输入音高一个半音'});
      const midiLabel = element('output','pitch-readout','MIDI '+input.midi+' · '+core.midiToPitch(input.midi).step+core.midiToPitch(input.midi).octave); midiLabel.setAttribute('aria-live','polite'); pitchGroup.appendChild(midiLabel);
      button(pitchGroup,'＋ 半音',()=>setInput({midi:input.midi+1}),{className:'step-button',aria:'升高输入音高一个半音'});
      const midiNumber = labeledField(pitchGroup,'音高编号','number',input.midi,v=>setInput({midi:Number(v)}),{min:0,max:127,step:1,aria:'MIDI音高编号'}); midiNumber.classList.add('compact-field');
      noteEntry.appendChild(pitchGroup);
      const cursorRow = element('div','cursor-controls');
      const leftCursor = button(cursorRow,'←',()=>moveSelection(-1),{className:'cursor-button',aria:'选择前一个音符'}); applyCursorIcon(leftCursor, 'left');
      const rightCursor = button(cursorRow,'→',()=>moveSelection(1),{className:'cursor-button',aria:'选择下一个音符'}); applyCursorIcon(rightCursor, 'right');
      const upCursor = button(cursorRow,'↑',()=>adjustPitch(1),{className:'cursor-button',aria:'升高所选音符'}); applyCursorIcon(upCursor, 'up');
      const downCursor = button(cursorRow,'↓',()=>adjustPitch(-1),{className:'cursor-button',aria:'降低所选音符'}); applyCursorIcon(downCursor, 'down');
      const advanceLabel = element('label','advance-toggle' + (autoAdvance ? ' active' : '')); const advance = element('input'); advance.type='checkbox';advance.checked=autoAdvance;advance.setAttribute('aria-label','光标后移');advance.addEventListener('change',()=>{autoAdvance=advance.checked;advanceLabel.classList.toggle('active',autoAdvance);}); advanceLabel.append(advance,element('span','','光标\n后移')); cursorRow.appendChild(advanceLabel);
      const undoCursor = button(cursorRow,'撤销',undo,{className:'cursor-button',aria:'撤销'}); applyCursorIcon(undoCursor, 'undo');
      const redoCursor = button(cursorRow,'重做',redo,{className:'cursor-button',aria:'重做'}); applyCursorIcon(redoCursor, 'redo');
      const deleteCursor = button(cursorRow,'删除',deleteSelection,{className:'cursor-button danger',aria:'删除'}); applyCursorIcon(deleteCursor, 'delete');
      noteEntry.appendChild(cursorRow);
      if (keyboardVisible) {
        const keyboard=element('div','piano-keyboard');
        for(let midi=48;midi<=83;midi++){const pitch=core.midiToPitch(midi);const black=[1,3,6,8,10].includes(midi%12);button(keyboard,pitch.step+(pitch.alter?'♯':'')+pitch.octave,()=>{setInput({midi});insertNote();},{className:'piano-key'+(black?' black-key':'')+(input.midi===midi?' key-active':'')});}
        noteEntry.appendChild(keyboard);
      }
      button(noteEntry,'＋ 插入音符',insertNote,{className:'button button-primary insert-button'});button(noteEntry,'休止符',insertRest,{className:'button button-light'});
      editor.appendChild(noteEntry); main.appendChild(editor);
      const capability = element('aside','capability-note editor-notice'); capability.append(element('span','note-icon','✦'),element('p','','识谱结果会进入当前编辑器供校对；同步文件可保存到 iCloud Drive 或其他云盘；MP3 在设备本地编码，视频导出需浏览器提供画面与编码支持。'));
      main.appendChild(capability); rootElement.appendChild(main); statusBox(rootElement);
      const footer = element('footer','save-footer');
      const saveLabel = element('span','',saveSummary()); saveLabel.setAttribute('data-save-summary','');
      const saveDetail = element('span','',lastSavedAt?'最近成功保存：'+lastSavedAt.toLocaleTimeString():'尚无成功保存记录'); saveDetail.setAttribute('data-save-detail','');
      footer.append(saveLabel,saveDetail); rootElement.appendChild(footer);
      if (selectedEventId) for (const eventNode of rootElement.querySelectorAll('.score-svg [data-event]')) {
        if (eventNode.getAttribute('data-event') === selectedEventId) eventNode.setAttribute('aria-label', '已选音符');
      }
    }

    const api = {
      initialize, createDocument, openDocument, closeEditor, createFolder, renameFolder, deleteFolder, renameDocument, duplicateDocument, deleteDocument, moveDocument, searchLibrary,
      setInput, chooseImport, selectEvent, selectMeasure, setPanel, undo, redo, updateMetadata, setNotation, transpose,
      addMeasure, deleteMeasure, insertNote, insertRest, insertMIDIChord, getMIDIDevices, connectMIDI, disconnectMIDI, addLyric, addLyricVerse, removeLyricVerse,
      beginSpan, setDynamic, toggleArrayValue, setAccidental, adjustPitch, addChordTone, moveSelection,
      deleteSelection, addPart, render, exportFile, exportSyncSnapshot, mergeSyncSnapshot, syncNow, saveNativeSyncSettings, clearNativeSyncSettings, recognizeImage, recognizeAudioWav,
      exportPDF, download, importData, play, stop, save,
      attachSourceImage, toggleOriginalView, readImageFile,
      getTemplates: () => core.TEMPLATES.map(t => clone(t)), getScore: () => activeScore(), getLibrary: () => clone(library),
      get status() { return persistError || statusText; }, get category() { return panel; }, get selectedEventId() { return selectedEventId; }
    };
    if (rootElement) renderRoot();
    if (win) win.addEventListener('beforeunload', () => { if (history) { try { updateRecord(); if (storage) storage.setItem(LIBRARY_KEY, JSON.stringify(library)); } catch (_) {} } if (detachMIDI) detachMIDI(); stop(); });
    return api;
  }
  return { createApp, categories: CATEGORIES.slice() };
}));

if (typeof window !== 'undefined' && window.document) {
  const start = function () {
    const mount = window.document.getElementById('app');
    if (!mount || window.scoreLabApp || !window.ScoreCore || !window.ScoreNotation || !window.ScoreAudio) return;
    const referenceDemo = new URLSearchParams(window.location.search).get('demo') === '1';
    let previewStorage;
    if (referenceDemo) {
      const values = new Map();
      previewStorage = {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
      };
    }
    window.scoreLabApp = window.ScoreApp.createApp({ root: mount, document: window.document, window, storage: previewStorage, referenceDemo });
    window.scoreLabApp.initialize().then(library => { if (referenceDemo && !library.activeId) window.scoreLabApp.createDocument('piano'); });
  };
  if (window.document.readyState === 'loading') window.document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
}
