/* YBA Станды — рендер и интерактив: вкладки, поиск, модалка, обновление данных. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const main = $('main'), statsEl = $('stats'), statusEl = $('status'),
    searchEl = $('search'), refreshBtn = $('refresh'),
    tabAccounts = $('tab-accounts'), tabStands = $('tab-stands'),
    footerUpd = $('footer-updated'),
    modal = $('modal'), modalContent = $('modal-content'), modalClose = $('modal-close');

  let accounts = [];
  let standIndex = new Map();
  let tab = 'accounts';
  let query = '';
  let loaded = false;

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
  const fUniq = n => plural(n, 'уникальный станд', 'уникальных станда', 'уникальных стандов');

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
    return `<div class="card">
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
      el.addEventListener('click', () => openAccount(list[i])));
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

  /* ===== Вкладки, поиск, обновление ===== */
  function setTab(t) {
    tab = t;
    tabAccounts.classList.toggle('active', t === 'accounts');
    tabStands.classList.toggle('active', t === 'stands');
    tabAccounts.setAttribute('aria-selected', String(t === 'accounts'));
    tabStands.setAttribute('aria-selected', String(t === 'stands'));
    render();
  }

  function render() {
    if (!loaded) { main.innerHTML = '<div class="empty">Загрузка данных…</div>'; return; }
    if (tab === 'accounts') renderAccounts(); else renderStands();
  }

  async function refresh() {
    refreshBtn.classList.add('loading');
    refreshBtn.disabled = true;
    setStatus('Загрузка…');
    try {
      accounts = await window.YBA.loadData();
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

  tabAccounts.addEventListener('click', () => setTab('accounts'));
  tabStands.addEventListener('click', () => setTab('stands'));
  searchEl.addEventListener('input', () => {
    query = searchEl.value.trim().toLowerCase();
    render();
  });
  refreshBtn.addEventListener('click', refresh);
  modalClose.addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeModal();
  });

  refresh();
})();
