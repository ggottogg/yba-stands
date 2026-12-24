/* YBA Станды — рендер, интерактив, правки через Apps Script. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const main = $('main'), statsEl = $('stats'), statusEl = $('status'),
    searchEl = $('search'), refreshBtn = $('refresh'),
    tabAccounts = $('tab-accounts'), tabStands = $('tab-stands'), tabJournal = $('tab-journal'),
    footerUpd = $('footer-updated'),
    modal = $('modal'), modalContent = $('modal-content'), modalClose = $('modal-close'),
    editModal = $('edit-modal'), editModalContent = $('edit-modal-content'), editModalClose = $('edit-modal-close'),
    editToggle = $('edit-toggle'), btnSettings = $('btn-settings'),
    settingsPanel = $('settings-panel'), scriptUrlInput = $('script-url'),
    authorNameInput = $('author-name'), btnTestUrl = $('btn-test-url'),
    btnSaveSettings = $('btn-save-settings'), settingsHint = $('settings-hint');

  let accounts = [];
  let standIndex = new Map();
  let journal = [];
  let tab = 'accounts';
  let query = '';
  let loaded = false;
  let editMode = false;

  /* ===== Настройки ===== */
  const SETTINGS_KEY = 'yba-settings';
  let settings = { scriptUrl: '', authorName: '' };
  let saveHintTimer = null;

  function loadSettings() {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      if (saved) settings = JSON.parse(saved);
    } catch (e) { /* ignore */ }
    scriptUrlInput.value = settings.scriptUrl || '';
    authorNameInput.value = settings.authorName || '';
  }

  function saveSettings() {
    settings.scriptUrl = scriptUrlInput.value.trim();
    settings.authorName = authorNameInput.value.trim();
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) { /* ignore */ }
    settingsHint.textContent = 'Настройки сохранены';
    settingsHint.className = 'settings-hint ok';
    clearTimeout(saveHintTimer);
    saveHintTimer = setTimeout(() => {
      settingsHint.textContent = '';
      settingsHint.className = 'settings-hint';
    }, 2000);
  }

  /* Проверка URL через JSONP: обычный fetch упрётся в CORS,
     а <script> грузится с любого домена. Apps Script отдаёт
     callback({...}) при наличии параметра callback (см. apps-script.js). */
  function jsonp(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      const name = 'ybaProbe_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
      const script = document.createElement('script');
      let finished = false;
      const timer = setTimeout(() => finish(new Error('таймаут')), timeoutMs || 10000);
      function finish(err, data) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        delete window[name];
        if (script.parentNode) script.parentNode.removeChild(script);
        err ? reject(err) : resolve(data);
      }
      window[name] = data => finish(null, data);
      script.onerror = () => finish(new Error('сеть или блокировка запроса'));
      script.src = url + (url.indexOf('?') === -1 ? '?' : '&') + 'callback=' + name;
      document.head.appendChild(script);
    });
  }

  function testScriptUrl() {
    clearTimeout(saveHintTimer);
    const url = scriptUrlInput.value.trim();
    if (!url) {
      settingsHint.textContent = 'Вставь URL и нажми «Проверить»';
      settingsHint.className = 'settings-hint';
      return;
    }
    settingsHint.textContent = 'Проверяю…';
    settingsHint.className = 'settings-hint';
    jsonp(url).then(data => {
      if (data && data.ok) {
        settingsHint.textContent = '✓ Apps Script отвечает';
        settingsHint.className = 'settings-hint ok';
      } else {
        settingsHint.textContent = '✕ Apps Script ответил неожиданный результат';
        settingsHint.className = 'settings-hint error';
      }
    }).catch(e => {
      settingsHint.textContent = '✕ Не отвечает: ' + e.message;
      settingsHint.className = 'settings-hint error';
    });
  }

  const esc = s => String(s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Русская множественная форма: 1 станд / 2 станда / 5 стандов */
  function plural(n, one, few, many) {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }
  const fAcc = n => plural(n, 'аккаунт', 'аккаунта', 'аккаунтов');
  const fStand = n => plural(n, 'станд', 'станда', 'стандов');
  const fUniq = n => plural(n, 'уникальный станд', 'уникальных стандов', 'уникальных стандов');

  function hue(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }

  /* ===== Аватарки аккаунтов: ник -> файл картинки =====
     Если для ника нет своей картинки, показываем градиент с первой буквой. */
  const AVATARS = {
    'ryba6665': 'assets/avatars/ryba6665.png'
  };

  function avatarHtml(acc) {
    const src = AVATARS[String(acc.nick).trim().toLowerCase()];
    if (src) {
      return `<img class="avatar avatar-img" src="${src}" alt="Аватар ${esc(acc.nick)}" loading="lazy">`;
    }
    const h = hue(acc.nick);
    return `<div class="avatar" style="background:linear-gradient(135deg,hsl(${h},62%,52%),hsl(${(h + 45) % 360},62%,38%))">${esc((acc.nick[0] || '?').toUpperCase())}</div>`;
  }

  function setStatus(msg, cls) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (cls ? ' ' + cls : '');
  }

  /* ===== Шапка: счётчики ===== */
  function renderStats() {
    const total = accounts.reduce((s, a) => s + a.stands.filter(x => !x.none).length, 0);
    statsEl.innerHTML =
      `<div class="stat-chip violet"><b>${accounts.length}</b> ${fAcc(accounts.length)}</div>` +
      `<div class="stat-chip gold"><b>${standIndex.size}</b> ${fUniq(standIndex.size)}</div>` +
      `<div class="stat-chip"><b>${total}</b> ${fStand(total)}</div>`;
  }

  /* ===== Карточка аккаунта ===== */
  function standChip(s) {
    if (s.none) return '<span class="stand none">Нет станда</span>';
    return `<span class="stand"><span class="name">${esc(s.name)}</span>` +
      (s.abbr ? `<span class="abbr">${esc(s.abbr)}</span>` : '') + '</span>';
  }

  function cardHtml(acc) {
    const real = acc.stands.filter(s => !s.none);
    const shown = acc.stands.slice(0, 6);
    const more = acc.stands.length - shown.length;
    const sub = !acc.stands.length ? 'нет записей'
      : !real.length ? 'нет станда' : `${real.length} ${fStand(real.length)}`;
    const editBtns = editMode ? `
      <div class="edit-btns">
        <button class="btn-edit" data-action="add" data-nick="${esc(acc.nick)}">+ Добавить</button>
        ${real.length ? `<button class="btn-edit" data-action="move" data-nick="${esc(acc.nick)}">↗ Перенести станд</button>` : ''}
        ${real.length ? `<button class="btn-edit" data-action="delete" data-nick="${esc(acc.nick)}">🗑 Удалить станд</button>` : ''}
      </div>` : '';
    return `<div class="card${editMode ? ' edit-mode' : ''}">
      <div class="card-head">
        ${avatarHtml(acc)}
        <div class="card-title">
          <div class="nick">${esc(acc.nick)}</div>
          <div class="card-sub">${sub}</div>
        </div>
        <div class="count-badge">${real.length}</div>
      </div>
      ${shown.length ? `<div class="stands">${shown.map(standChip).join('')}${more > 0 ? `<span class="stand more">+${more}</span>` : ''}</div>` : ''}
      ${acc.note ? `<div class="note">${esc(acc.note)}</div>` : ''}
      ${editBtns}
    </div>`;
  }

  function matches(acc, q) {
    if (!q) return true;
    if (acc.nick.toLowerCase().includes(q)) return true;
    return acc.stands.some(s => !s.none &&
      (s.name.toLowerCase().includes(q) || (s.abbr && s.abbr.toLowerCase().includes(q))));
  }

  function renderAccounts() {
    const list = accounts.filter(a => matches(a, query));
    if (!list.length) {
      main.innerHTML = `<div class="empty">${query ? 'Ничего не найдено' : 'В таблице пока нет аккаунтов'}</div>`;
      return;
    }
    main.innerHTML = `<div class="accounts-grid">${list.map(cardHtml).join('')}</div>`;
    main.querySelectorAll('.card').forEach((el, i) =>
      el.addEventListener('click', e => {
        if (e.target.closest('.btn-edit')) return; // не открывать модалку при клике на кнопку
        openAccount(list[i]);
      }));
    if (editMode) {
      main.querySelectorAll('.btn-edit').forEach(btn => {
        btn.addEventListener('click', e => {
          e.stopPropagation();
          const action = btn.dataset.action;
          const nick = btn.dataset.nick;
          if (action === 'add') openAddForm(nick);
          else if (action === 'move') openMoveForm(nick);
          else if (action === 'delete') openDeleteForm(nick);
        });
      });
    }
  }

  /* ===== Вкладка «Станды» ===== */
  function standEntries() {
    return [...standIndex.values()].map(e => ({
      name: e.name, abbr: e.abbr, owners: [...new Set(e.owners)]
    }));
  }

  function renderStands() {
    let list = standEntries();
    if (query) list = list.filter(e =>
      e.name.toLowerCase().includes(query) ||
      (e.abbr && e.abbr.toLowerCase().includes(query)) ||
      e.owners.some(o => o.toLowerCase().includes(query)));
    list.sort((a, b) => b.owners.length - a.owners.length || a.name.localeCompare(b.name, 'ru'));
    if (!list.length) {
      main.innerHTML = `<div class="empty">${query ? 'Ничего не найдено' : 'В таблице пока нет стандов'}</div>`;
      return;
    }
    main.innerHTML = `<div class="stands-grid">${list.map(e =>
      `<div class="stand-row">
        <div class="s-name">${esc(e.name)}${e.abbr ? ` <span class="s-abbr">(${esc(e.abbr)})</span>` : ''}</div>
        <div class="who"><b>${e.owners.length} ${fAcc(e.owners.length)}</b>${esc(e.owners.slice(0, 2).join(', '))}${e.owners.length > 2 ? '…' : ''}</div>
      </div>`).join('')}</div>`;
    main.querySelectorAll('.stand-row').forEach((el, i) =>
      el.addEventListener('click', () => openStand(list[i])));
  }

  /* ===== Вкладка «Журнал» ===== */
  function renderJournal() {
    if (!journal.length) {
      main.innerHTML = '<div class="empty">Журнал пуст — правок ещё не было</div>';
      return;
    }
    main.innerHTML = `<div class="journal-list">${journal.map(j =>
      `<div class="journal-item">
        <div class="journal-date">${esc(j.date)}</div>
        <div class="journal-action">${esc(j.action)}</div>
        <div class="journal-stand">${esc(j.stand)}</div>
        <div class="journal-route">${esc(j.route)}</div>
        <div class="journal-author">автор: ${esc(j.author)}</div>
      </div>`).join('')}</div>`;
  }

  /* ===== Модалка ===== */
  function openModal(html) {
    modalContent.innerHTML = html;
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function openEditModal(html) {
    editModalContent.innerHTML = html;
    editModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeEditModal() {
    editModal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function openAccount(acc) {
    const real = acc.stands.filter(s => !s.none);
    const rows = acc.stands.map(s => s.none
      ? '<div class="modal-stand"><span class="m-none">Нет станда</span></div>'
      : `<div class="modal-stand"><span class="m-name">${esc(s.name)}</span>${s.abbr ? `<span class="m-abbr">${esc(s.abbr)}</span>` : ''}</div>`).join('');
    openModal(
      `<div class="modal-title">${esc(acc.nick)}</div>
       <div class="modal-sub">${acc.stands.length ? `${real.length} ${fStand(real.length)}` : 'нет записей'}</div>
       ${acc.note ? `<div class="note" style="margin-bottom:14px">${esc(acc.note)}</div>` : ''}
       <div class="modal-list">${rows || '<div class="modal-sub">Станды не указаны</div>'}</div>`);
  }

  function openStand(e) {
    openModal(
      `<div class="modal-title">${esc(e.name)}${e.abbr ? ` <span class="s-abbr">(${esc(e.abbr)})</span>` : ''}</div>
       <div class="modal-sub">${e.owners.length} ${fAcc(e.owners.length)}</div>
       <div class="modal-list">${e.owners.map(o =>
          `<div class="modal-stand"><span class="m-name">${esc(o)}</span></div>`).join('')}</div>`);
  }

  /* ===== Формы правок ===== */
  function openMoveForm(nick) {
    const acc = accounts.find(a => a.nick === nick);
    if (!acc) return;
    const realStands = acc.stands.filter(s => !s.none);
    if (!realStands.length) {
      setStatus('У этого аккаунта нет стандов для переноса', 'error');
      return;
    }
    /* value — сырое значение ячейки колонки B (Apps Script ищет именно по нему),
       подпись — полное название после применения алиасов */
    const standOptions = realStands.map(s =>
      `<option value="${esc(s.raw || s.name)}">${esc(s.name)}${s.abbr ? ` (${esc(s.abbr)})` : ''}</option>`).join('');
    const targetOptions = accounts.filter(a => a.nick !== nick).map(a =>
      `<option value="${esc(a.nick)}">${esc(a.nick)}</option>`).join('');
    openEditModal(
      `<div class="edit-form-title">Перенос станда</div>
       <div class="edit-form-sub">Из аккаунта <b>${esc(nick)}</b></div>
       <div class="edit-field">
         <label>Какой станд?</label>
         <select id="move-stand">${standOptions}</select>
       </div>
       <div class="edit-field">
         <label>В какой аккаунт?</label>
         <select id="move-target">${targetOptions}</select>
       </div>
       <div class="edit-actions">
         <button class="btn-primary" id="move-submit">Перенести</button>
         <button class="btn-cancel" id="move-cancel">Отмена</button>
       </div>
       <div class="edit-result" id="move-result"></div>`);
    $('move-cancel').addEventListener('click', closeEditModal);
    $('move-submit').addEventListener('click', () => submitEdit('move', {
      stand: $('move-stand').value,
      from: nick,
      to: $('move-target').value
    }, 'move-result'));
  }

  function openAddForm(nick) {
    openEditModal(
      `<div class="edit-form-title">Добавить станд</div>
       <div class="edit-form-sub">В аккаунт <b>${esc(nick)}</b></div>
       <div class="edit-field">
         <label>Название станда</label>
         <input type="text" id="add-stand" placeholder="Например: Silver Chariot">
       </div>
       <div class="edit-actions">
         <button class="btn-primary" id="add-submit">Добавить</button>
         <button class="btn-cancel" id="add-cancel">Отмена</button>
       </div>
       <div class="edit-result" id="add-result"></div>`);
    $('add-cancel').addEventListener('click', closeEditModal);
    $('add-submit').addEventListener('click', () => submitEdit('add', {
      stand: $('add-stand').value.trim(),
      account: nick
    }, 'add-result'));
  }

  function openDeleteForm(nick) {
    const acc = accounts.find(a => a.nick === nick);
    if (!acc) return;
    const realStands = acc.stands.filter(s => !s.none);
    if (!realStands.length) {
      setStatus('У этого аккаунта нет стандов для удаления', 'error');
      return;
    }
    const standOptions = realStands.map(s =>
      `<option value="${esc(s.raw || s.name)}">${esc(s.name)}${s.abbr ? ` (${esc(s.abbr)})` : ''}</option>`).join('');
    openEditModal(
      `<div class="edit-form-title">Удалить станд</div>
       <div class="edit-form-sub">Из аккаунта <b>${esc(nick)}</b></div>
       <div class="edit-field">
         <label>Какой станд?</label>
         <select id="delete-stand">${standOptions}</select>
       </div>
       <div class="edit-actions">
         <button class="btn-danger" id="delete-submit">Удалить</button>
         <button class="btn-cancel" id="delete-cancel">Отмена</button>
       </div>
       <div class="edit-result" id="delete-result"></div>`);
    $('delete-cancel').addEventListener('click', closeEditModal);
    $('delete-submit').addEventListener('click', () => submitEdit('delete', {
      stand: $('delete-stand').value,
      account: nick
    }, 'delete-result'));
  }

  async function submitEdit(op, data, resultId) {
    const resultEl = $(resultId);
    if (!settings.scriptUrl) {
      resultEl.textContent = '✕ URL Apps Script не настроен. Нажми ⚙️ и вставь URL.';
      resultEl.className = 'edit-result error';
      return;
    }
    if (!settings.authorName) {
      resultEl.textContent = '✕ Укажи свой ник в настройках (⚙️).';
      resultEl.className = 'edit-result error';
      return;
    }
    data.author = settings.authorName;
    resultEl.textContent = 'Отправляю…';
    resultEl.className = 'edit-result';
    try {
      /* «Простой» POST: Content-Type text/plain — без preflight-запроса.
         Apps Script не отдаёт CORS-заголовки, поэтому ответ прочитать нельзя;
         mode: 'no-cors' нужен, чтобы запрос точно не упал. */
      await fetch(settings.scriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(data),
        mode: 'no-cors'
      });
    } catch (e) {
      resultEl.textContent = '✕ Не отправлено: ' + e.message;
      resultEl.className = 'edit-result error';
      return;
    }
    /* Подтверждаем изменение перезагрузкой таблицы: опрашиваем CSV,
       пока правка не появится в данных (или пока не выйдет таймаут) */
    resultEl.textContent = 'Записываю в таблицу…';
    const ok = await verifyEdit(op, data, 12000);
    if (ok) {
      resultEl.textContent = '✓ Готово';
      resultEl.className = 'edit-result ok';
      closeEditModal();
      refresh();
    } else {
      resultEl.textContent = '✕ Изменение не подтвердилось. Попробуй ещё раз или проверь вкладку «Журнал».';
      resultEl.className = 'edit-result error';
    }
  }

  /* Опрашивает таблицу, пока правка не появится в данных */
  function verifyEdit(op, data, timeoutMs) {
    const start = Date.now();
    function check() {
      return window.YBA.loadData().then(res => {
        const has = (nick, raw) => {
          const a = res.accounts.find(x => x.nick === nick);
          return !!(a && a.stands.some(s => !s.none && (s.raw || s.name) === raw));
        };
        let done;
        if (op === 'move') done = has(data.to, data.stand) && !has(data.from, data.stand);
        else if (op === 'add') done = has(data.account, data.stand);
        else done = !has(data.account, data.stand); // delete
        if (done) return true;
        if (Date.now() - start > timeoutMs) return false;
        return new Promise(r => setTimeout(r, 1500)).then(check);
      }).catch(() => false);
    }
    return check();
  }

  /* ===== Вкладки, поиск, обновление ===== */
  function setTab(t) {
    tab = t;
    tabAccounts.classList.toggle('active', t === 'accounts');
    tabStands.classList.toggle('active', t === 'stands');
    tabJournal.classList.toggle('active', t === 'journal');
    tabAccounts.setAttribute('aria-selected', String(t === 'accounts'));
    tabStands.setAttribute('aria-selected', String(t === 'stands'));
    tabJournal.setAttribute('aria-selected', String(t === 'journal'));
    render();
  }

  function render() {
    if (!loaded) { main.innerHTML = '<div class="empty">Загрузка данных…</div>'; return; }
    if (tab === 'accounts') renderAccounts();
    else if (tab === 'stands') renderStands();
    else if (tab === 'journal') renderJournal();
  }

  async function refresh() {
    refreshBtn.classList.add('loading');
    refreshBtn.disabled = true;
    setStatus('Загрузка…');
    try {
      const data = await window.YBA.loadData();
      accounts = data.accounts;
      journal = data.journal || [];
      standIndex = window.YBA.buildStandIndex(accounts);
      loaded = true;
      footerUpd.textContent = 'Обновлено ' + new Date().toLocaleString('ru-RU');
      setStatus('Данные загружены', 'ok');
      renderStats();
      render();
    } catch (e) {
      console.error(e);
      setStatus('Не удалось загрузить данные', 'error');
      main.innerHTML = '<div class="empty">Не удалось загрузить данные из таблицы.<br>Нажмите «Обновить», чтобы повторить.</div>';
    } finally {
      refreshBtn.classList.remove('loading');
      refreshBtn.disabled = false;
    }
  }

  /* ===== Обработчики ===== */
  tabAccounts.addEventListener('click', () => setTab('accounts'));
  tabStands.addEventListener('click', () => setTab('stands'));
  tabJournal.addEventListener('click', () => setTab('journal'));
  searchEl.addEventListener('input', () => {
    query = searchEl.value.trim().toLowerCase();
    render();
  });
  refreshBtn.addEventListener('click', refresh);
  modalClose.addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  editModalClose.addEventListener('click', closeEditModal);
  editModal.addEventListener('click', e => { if (e.target === editModal) closeEditModal(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!modal.classList.contains('hidden')) closeModal();
      if (!editModal.classList.contains('hidden')) closeEditModal();
    }
  });

  editToggle.addEventListener('click', () => {
    editMode = !editMode;
    editToggle.classList.toggle('active', editMode);
    render();
  });

  btnSettings.addEventListener('click', () => {
    settingsPanel.classList.toggle('hidden');
  });
  btnTestUrl.addEventListener('click', testScriptUrl);
  btnSaveSettings.addEventListener('click', saveSettings);

  loadSettings();
  refresh();
})();