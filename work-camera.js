/* Yao 本機工作相機
   - 照片只存在這台裝置的 IndexedDB，不進手機相簿、不上雲端。
   - 拍照當下選案場＋分類，壓縮後存檔，檔名：案場_日期_分類_序號.jpg
   - 照片牆可依日期／案場／分類篩選、看大圖、刪除、打包匯出（zip 或系統分享）。 */
(() => {
  'use strict';
  if (window.YaoWorkCamera) return;

  const DB_NAME = 'yao-work-camera';
  const STORE = 'photos';
  const PREF_KEY = 'YAO_WORK_CAMERA_PREF';
  const DEFAULT_CATEGORIES = ['施工進度', '材料查驗', '缺失改善', '完工驗收', '其他'];
  const MAX_EDGE = 2000;
  const JPEG_QUALITY = 0.82;

  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayISO = () => isoOf(new Date());
  const fmtBytes = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
  const safeNamePart = s => String(s || '').trim().replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '') || '未指定';

  function toast(message) {
    const box = document.querySelector('#toast');
    if (!box) return;
    box.textContent = message;
    box.classList.add('show');
    setTimeout(() => box.classList.remove('show'), 2200);
  }

  /* ---------- IndexedDB ---------- */
  let dbPromise = null;
  function openDB() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        if (!window.indexedDB) { reject(new Error('此瀏覽器不支援本機照片儲存')); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const store = db.createObjectStore(STORE, { keyPath: 'id' });
            store.createIndex('date', 'date', { unique: false });
            store.createIndex('projectId', 'projectId', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('本機照片資料庫開啟失敗'));
      });
    }
    return dbPromise;
  }
  async function tx(mode, run) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const store = transaction.objectStore(STORE);
      let result;
      try { result = run(store); } catch (e) { reject(e); return; }
      transaction.oncomplete = () => resolve(result && 'result' in Object(result) ? result.result : result);
      transaction.onerror = () => reject(transaction.error || new Error('本機照片儲存失敗'));
      transaction.onabort = () => reject(transaction.error || new Error('本機照片儲存中斷'));
    });
  }
  const allPhotos = () => tx('readonly', store => store.getAll())
    .then(rows => (rows || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
  const putPhoto = photo => tx('readwrite', store => store.put(photo));
  const deletePhoto = id => tx('readwrite', store => store.delete(id));
  async function deleteMany(ids) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      ids.forEach(id => store.delete(id));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  }

  /* ---------- 偏好（記住上次案場／分類） ---------- */
  function loadPref() {
    try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch { return {}; }
  }
  function savePref(patch) {
    try { localStorage.setItem(PREF_KEY, JSON.stringify({ ...loadPref(), ...patch })); } catch {}
  }

  function projectList() {
    try {
      const list = window.YaoWorkspace?.listProjects?.() || [];
      return list.filter(p => !p.archived);
    } catch { return []; }
  }

  /* ---------- 壓縮 ---------- */
  async function loadBitmap(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
      catch { try { return await createImageBitmap(file); } catch {} }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  async function compress(file) {
    const source = await loadBitmap(file);
    const w = source.width || source.naturalWidth;
    const h = source.height || source.naturalHeight;
    if (!w || !h) throw new Error('讀不到這張照片');
    const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    if (source.close) source.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob) throw new Error('照片壓縮失敗');
    return { blob, width: canvas.width, height: canvas.height };
  }

  async function saveFiles(files, { projectId, projectName, category }) {
    const existing = await allPhotos();
    const date = todayISO();
    const usedNames = new Set(existing.map(p => p.name));
    let seq = existing.filter(p => String(p.projectId) === String(projectId) && p.date === date && p.category === category).length;
    let saved = 0;
    for (const file of files) {
      if (!file || !String(file.type || '').startsWith('image/')) continue;
      const { blob, width, height } = await compress(file);
      let name;
      do {
        seq += 1;
        name = `${safeNamePart(projectName)}_${date.replaceAll('-', '')}_${safeNamePart(category)}_${String(seq).padStart(3, '0')}.jpg`;
      } while (usedNames.has(name));
      usedNames.add(name);
      await putPhoto({
        id: (crypto.randomUUID ? crypto.randomUUID() : `p${Date.now()}-${Math.random().toString(36).slice(2, 9)}`),
        projectId: String(projectId || ''),
        projectName: projectName || '未指定案場',
        category,
        date,
        createdAt: Date.now(),
        name,
        size: blob.size,
        width,
        height,
        blob
      });
      saved += 1;
    }
    return saved;
  }

  /* ---------- Stored ZIP（無外部依賴） ---------- */
  const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    return table;
  })();
  function crc32(bytes) {
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
  }
  async function makeZip(photos) {
    const encoder = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const photo of photos) {
      const data = new Uint8Array(await photo.blob.arrayBuffer());
      const nameBytes = encoder.encode(photo.name);
      const crc = crc32(data);
      const when = new Date(photo.createdAt || Date.now());
      const dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2);
      const dosDate = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 檔名
      local.setUint16(8, 0, true);      // stored，不壓縮（JPEG 本身已壓縮）
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, nameBytes.length, true);
      chunks.push(new Uint8Array(local.buffer), nameBytes, data);

      const head = new DataView(new ArrayBuffer(46));
      head.setUint32(0, 0x02014b50, true);
      head.setUint16(4, 20, true);
      head.setUint16(6, 20, true);
      head.setUint16(8, 0x0800, true);
      head.setUint16(10, 0, true);
      head.setUint16(12, dosTime, true);
      head.setUint16(14, dosDate, true);
      head.setUint32(16, crc, true);
      head.setUint32(20, data.length, true);
      head.setUint32(24, data.length, true);
      head.setUint16(28, nameBytes.length, true);
      head.setUint32(42, offset, true);
      central.push(new Uint8Array(head.buffer), nameBytes);
      offset += 30 + nameBytes.length + data.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, photos.length, true);
    end.setUint16(10, photos.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /* ---------- UI ---------- */
  let root = null;
  let photos = [];
  let objectUrls = [];
  let filters = { date: 'all', projectId: 'all', category: 'all' };
  let busy = false;

  function revokeUrls() {
    objectUrls.forEach(url => URL.revokeObjectURL(url));
    objectUrls = [];
  }
  function urlFor(photo) {
    const url = URL.createObjectURL(photo.blob);
    objectUrls.push(url);
    return url;
  }
  function filtered() {
    return photos.filter(p =>
      (filters.date === 'all' || p.date === filters.date) &&
      (filters.projectId === 'all' || String(p.projectId) === String(filters.projectId)) &&
      (filters.category === 'all' || p.category === filters.category));
  }
  function currentSelection() {
    const projectSel = root.querySelector('#wcProject');
    const custom = root.querySelector('#wcCustomCategory')?.value.trim();
    const category = custom || root.querySelector('.wc-chip.on')?.dataset.category || '施工進度';
    const projectId = projectSel?.value || '';
    const projectName = projectSel?.selectedOptions?.[0]?.textContent?.trim() || '未指定案場';
    return { projectId, projectName, category };
  }

  function buildRoot() {
    root = document.createElement('div');
    root.id = 'yaoWorkCamera';
    root.className = 'wc-overlay hidden';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '工作相機');
    document.body.append(root);
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
  }

  async function render() {
    if (!root) buildRoot();
    photos = await allPhotos().catch(() => []);
    const pref = loadPref();
    const projects = projectList();
    const categories = [...new Set([...DEFAULT_CATEGORIES, ...photos.map(p => p.category).filter(Boolean)])];
    const selectedCategory = pref.category && categories.includes(pref.category) ? pref.category : '施工進度';
    const dates = [...new Set(photos.map(p => p.date))].sort().reverse();
    const totalSize = photos.reduce((sum, p) => sum + (p.size || 0), 0);
    const rows = filtered();
    revokeUrls();

    root.innerHTML = `
      <div class="wc-sheet">
        <header class="wc-head">
          <div><h2>📷 工作相機</h2><p>照片只存在這支手機，不進相簿、不上雲端</p></div>
          <button type="button" class="wc-close" data-wc="close" aria-label="關閉">×</button>
        </header>

        <section class="wc-capture">
          <label class="wc-field">案場
            <select id="wcProject">
              <option value="">未指定案場</option>
              ${projects.map(p => `<option value="${esc(p.id)}" ${String(p.id) === String(pref.projectId || '') ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
            </select>
          </label>
          <div class="wc-field"><span>分類</span>
            <div class="wc-chips">
              ${categories.map(c => `<button type="button" class="wc-chip ${c === selectedCategory ? 'on' : ''}" data-wc="category" data-category="${esc(c)}">${esc(c)}</button>`).join('')}
            </div>
            <input id="wcCustomCategory" type="text" maxlength="20" placeholder="自訂分類（填了就用這個）" value="${esc(pref.customCategory || '')}">
          </div>
          <div class="wc-shoot-row">
            <label class="wc-shoot ${busy ? 'is-busy' : ''}">
              ${busy ? '儲存中…' : '📸 拍照'}
              <input id="wcCaptureInput" type="file" accept="image/*" capture="environment" ${busy ? 'disabled' : ''}>
            </label>
            <label class="wc-album">
              從相簿加入
              <input id="wcAlbumInput" type="file" accept="image/*" multiple ${busy ? 'disabled' : ''}>
            </label>
          </div>
          <p class="wc-hint">拍完自動壓縮存好，分類選一次會記住，連續拍不用重選。</p>
        </section>

        <section class="wc-gallery">
          <div class="wc-gallery-head">
            <h3>本機照片</h3>
            <span>${photos.length} 張 · 已用 ${fmtBytes(totalSize)}</span>
          </div>
          <div class="wc-filters">
            <select id="wcFilterDate" aria-label="依日期篩選">
              <option value="all">全部日期</option>
              ${dates.map(d => `<option value="${esc(d)}" ${filters.date === d ? 'selected' : ''}>${esc(d.replaceAll('-', '/'))}</option>`).join('')}
            </select>
            <select id="wcFilterProject" aria-label="依案場篩選">
              <option value="all">全部案場</option>
              ${[...new Map(photos.map(p => [String(p.projectId), p.projectName])).entries()].map(([id, name]) => `<option value="${esc(id)}" ${String(filters.projectId) === id ? 'selected' : ''}>${esc(name)}</option>`).join('')}
            </select>
            <select id="wcFilterCategory" aria-label="依分類篩選">
              <option value="all">全部分類</option>
              ${categories.map(c => `<option value="${esc(c)}" ${filters.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
          </div>
          ${rows.length ? `<div class="wc-grid">${rows.map(p => `
            <button type="button" class="wc-thumb" data-wc="view" data-id="${esc(p.id)}">
              <img src="${urlFor(p)}" alt="${esc(p.name)}" loading="lazy">
              <span>${esc(p.category)} · ${esc(p.date.slice(5).replace('-', '/'))}</span>
            </button>`).join('')}</div>`
            : '<div class="wc-empty">還沒有符合的照片。選好案場和分類，按上面的拍照開始。</div>'}
          <div class="wc-actions">
            <button type="button" class="wc-primary" data-wc="export" ${rows.length ? '' : 'disabled'}>打包匯出目前 ${rows.length} 張</button>
            <button type="button" class="wc-danger" data-wc="clear" ${rows.length ? '' : 'disabled'}>清除目前篩選</button>
          </div>
          <p class="wc-hint">匯出會用系統分享（可存到檔案／傳電腦），不支援時自動下載 zip。匯出後再清除，本機就不會一直累積。</p>
        </section>
      </div>
      <div class="wc-viewer hidden" id="wcViewer"></div>`;
  }

  async function open() {
    if (!root) buildRoot();
    root.classList.remove('hidden');
    document.body.classList.add('wc-open');
    await render();
  }
  function close() {
    if (!root) return;
    root.classList.add('hidden');
    document.body.classList.remove('wc-open');
    revokeUrls();
  }

  function viewPhoto(id) {
    const photo = photos.find(p => String(p.id) === String(id));
    if (!photo) return;
    const viewer = root.querySelector('#wcViewer');
    viewer.innerHTML = `
      <div class="wc-viewer-card">
        <img src="${urlFor(photo)}" alt="${esc(photo.name)}">
        <div class="wc-viewer-meta">
          <strong>${esc(photo.name)}</strong>
          <span>${esc(photo.projectName)} · ${esc(photo.category)} · ${esc(photo.date.replaceAll('-', '/'))} · ${fmtBytes(photo.size || 0)}</span>
        </div>
        <div class="wc-actions">
          <button type="button" class="wc-primary" data-wc="share-one" data-id="${esc(photo.id)}">分享／下載</button>
          <button type="button" class="wc-danger" data-wc="delete-one" data-id="${esc(photo.id)}">刪除</button>
          <button type="button" data-wc="close-viewer">關閉</button>
        </div>
      </div>`;
    viewer.classList.remove('hidden');
  }

  async function shareFiles(list, zipName) {
    const files = list.map(p => new File([p.blob], p.name, { type: 'image/jpeg' }));
    if (navigator.canShare && navigator.share && navigator.canShare({ files })) {
      await navigator.share({ files, title: '工作照片' });
      return 'share';
    }
    const zip = await makeZip(list);
    downloadBlob(zip, zipName);
    return 'zip';
  }

  async function onClick(event) {
    const button = event.target.closest('[data-wc]');
    if (!button) {
      if (event.target === root) close();
      return;
    }
    const action = button.dataset.wc;
    if (action === 'close') close();
    else if (action === 'category') {
      root.querySelectorAll('.wc-chip').forEach(chip => chip.classList.toggle('on', chip === button));
      const custom = root.querySelector('#wcCustomCategory');
      if (custom) custom.value = '';
      savePref({ category: button.dataset.category, customCategory: '' });
    } else if (action === 'view') viewPhoto(button.dataset.id);
    else if (action === 'close-viewer') root.querySelector('#wcViewer')?.classList.add('hidden');
    else if (action === 'delete-one') {
      const photo = photos.find(p => String(p.id) === String(button.dataset.id));
      if (photo && confirm(`刪除 ${photo.name}？\n這張只存在這支手機，刪除後無法復原。`)) {
        await deletePhoto(photo.id);
        toast('照片已刪除');
        await render();
      }
    } else if (action === 'share-one') {
      const photo = photos.find(p => String(p.id) === String(button.dataset.id));
      if (!photo) return;
      try { await shareFiles([photo], photo.name.replace(/\.jpg$/i, '.zip')); }
      catch (e) { if (e?.name !== 'AbortError') toast('分享失敗，請再試一次'); }
    } else if (action === 'export') {
      const rows = filtered();
      if (!rows.length || busy) return;
      busy = true;
      button.disabled = true;
      button.textContent = '打包中…';
      try {
        const stamp = todayISO().replaceAll('-', '');
        await shareFiles(rows, `工作照片_${stamp}.zip`);
        toast(`已匯出 ${rows.length} 張照片`);
      } catch (e) {
        if (e?.name !== 'AbortError') { console.error(e); toast('匯出失敗，請再試一次'); }
      } finally { busy = false; await render(); }
    } else if (action === 'clear') {
      const rows = filtered();
      if (!rows.length) return;
      if (confirm(`清除目前篩選的 ${rows.length} 張照片？\n請確認已經匯出備份，刪除後無法復原。`)) {
        await deleteMany(rows.map(p => p.id));
        toast(`已清除 ${rows.length} 張照片`);
        await render();
      }
    }
  }

  async function onChange(event) {
    const id = event.target.id;
    if (id === 'wcProject') { savePref({ projectId: event.target.value }); return; }
    if (id === 'wcCustomCategory') { savePref({ customCategory: event.target.value.trim() }); return; }
    if (id === 'wcFilterDate') { filters.date = event.target.value; await render(); return; }
    if (id === 'wcFilterProject') { filters.projectId = event.target.value; await render(); return; }
    if (id === 'wcFilterCategory') { filters.category = event.target.value; await render(); return; }
    if (id === 'wcCaptureInput' || id === 'wcAlbumInput') {
      const files = [...(event.target.files || [])];
      event.target.value = '';
      if (!files.length || busy) return;
      const selection = currentSelection();
      savePref({ projectId: selection.projectId, category: selection.category, customCategory: root.querySelector('#wcCustomCategory')?.value.trim() || '' });
      busy = true;
      await render();
      try {
        const saved = await saveFiles(files, selection);
        toast(saved ? `已存 ${saved} 張到本機（${selection.projectName} · ${selection.category}）` : '沒有存到照片');
      } catch (e) {
        console.error(e);
        toast(e.message || '照片儲存失敗');
      } finally {
        busy = false;
        await render();
      }
    }
  }

  /* ---------- 快速記錄選單（底部＋） ---------- */
  let menu = null;
  function closeQuickMenu() { menu?.classList.add('hidden'); }
  function openQuickMenu() {
    if (!menu) {
      menu = document.createElement('div');
      menu.className = 'wc-menu-overlay hidden';
      menu.innerHTML = `
        <div class="wc-menu" role="dialog" aria-modal="true" aria-label="快速記錄">
          <h3>快速記錄</h3>
          <button type="button" data-wc-menu="camera"><span>📷</span><strong>工作拍照</strong><small>分類存手機，不進相簿</small></button>
          <button type="button" data-wc-menu="voice"><span>🎙️</span><strong>語音記錄</strong><small>講完轉文字進隨手記</small></button>
          <button type="button" data-wc-menu="note"><span>✏️</span><strong>快速記錄</strong><small>一句話先記下來</small></button>
          <button type="button" data-wc-menu="item"><span>🧾</span><strong>新增工作</strong><small>正式工作／查驗／進料</small></button>
          <button type="button" class="wc-menu-cancel" data-wc-menu="cancel">取消</button>
        </div>`;
      document.body.append(menu);
      menu.addEventListener('click', event => {
        if (event.target === menu) { closeQuickMenu(); return; }
        const button = event.target.closest('[data-wc-menu]');
        if (!button) return;
        const action = button.dataset.wcMenu;
        closeQuickMenu();
        if (action === 'camera') open();
        else if (action === 'voice') (window.yaoHomeVoice || window.openInboxModal)?.();
        else if (action === 'note') window.openInboxModal?.();
        else if (action === 'item') window.openItemModal?.();
      });
    }
    menu.classList.remove('hidden');
  }

  async function countOn(date) {
    try { return (await allPhotos()).filter(p => p.date === date).length; }
    catch { return 0; }
  }
  async function summaryOn(date) {
    try {
      const rows = (await allPhotos()).filter(p => p.date === date);
      const byCategory = {};
      rows.forEach(p => { byCategory[p.category] = (byCategory[p.category] || 0) + 1; });
      return { count: rows.length, byCategory, names: rows.map(p => p.name) };
    } catch { return { count: 0, byCategory: {}, names: [] }; }
  }

  window.YaoWorkCamera = Object.freeze({ open, close, openQuickMenu, countOn, summaryOn });
})();
