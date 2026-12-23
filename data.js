/* YBA Стенды — загрузка и парсинг данных из публичной Google-таблицы.
   Формат: колонка A — ник аккаунта (только в первой строке группы),
   колонка B — станд/скин, колонка C — заметка. Пустая строка = разделитель групп.
   None/NONE (без учёта регистра) = «нет стэнда».Stand может стоять и в строке с ником. */
window.YBA = (function () {
  'use strict';

  const SHEET_ID = '1gTA8LKV_sUz1gP-Ps04_oqbV5v8foUJc-C-q6D1uxvU';
  const csvUrl = () => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=0&t=${Date.now()}`;
  const gvizUrl = () => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz?tqx=out:json&gid=0&t=${Date.now()}`;

  /* ===== CSV-парсер (кавычки, BOM, \r\n) ===== */
  function parseCsv(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = [];
    let row = [], cell = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else inQ = false;
        } else cell += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.map(r => r.map(c => c.trim()));
  }

  const isNone = s => /^none$/i.test(s);

  /* «The World: Ultimate (TWAU)» -> {name:'The World: Ultimate', abbr:'TWAU'} */
  function splitName(s) {
    const m = s.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    return m ? { name: m[1].trim(), abbr: m[2].trim() } : { name: s, abbr: '' };
  }

  /* ===== Разбор строк в группы аккаунтов ===== */
  function parseRows(rows) {
    const accounts = [];
    let cur = null, last = null;
    rows.forEach((r, idx) => {
      const a = r[0] || '', b = r[1] || '', c = r[2] || '';
      if (!a && !b && !c) { cur = null; return; }          // пустая строка — конец группы
      /* Первая строка — заголовок таблицы («Никнейм,Стенды» или только ник), пропускаем */
      if (idx === 0 && (!b ||
        /^(ник|никнейм|nick|nickname|аккаунт|account|игрок|player|юзер|user)$/i.test(a) ||
        /^(стенд|стенды|stand|stands|скин|скины|skin|skins)$/i.test(b))) return;
      if (a) {                                              // новый аккаунт
        cur = { nick: a, note: c, stands: [] };
        accounts.push(cur);
        last = cur;
        if (b) cur.stands.push(isNone(b) ? { none: true } : Object.assign({ none: false }, splitName(b)));
      } else {
        /* Строка без ника: станд текущего аккаунта; если группы нет (после пустой
           строки) — приписываем последнюю, чтобы данные не терялись молча */
        const t = cur || last;
        if (!t) return;
        if (b) t.stands.push(isNone(b) ? { none: true } : Object.assign({ none: false }, splitName(b)));
        if (c && !t.note) t.note = c;
      }
    });
    return accounts;
  }

  /* ===== Индекс: станд -> аккаунты (для вкладки «Стенды») ===== */
  function buildStandIndex(accounts) {
    const map = new Map();
    accounts.forEach(acc => acc.stands.forEach(s => {
      if (s.none) return;
      const key = s.name.toLowerCase();
      let e = map.get(key);
      if (!e) { e = { name: s.name, abbr: s.abbr, owners: [] }; map.set(key, e); }
      if (!e.abbr && s.abbr) e.abbr = s.abbr;
      e.owners.push(acc.nick);
    }));
    return map;
  }

  /* ===== Загрузка: CSV-эндпоинт, при сбое — gviz-запасной ===== */
  async function fetchText(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  }

  function parseGviz(text) {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('Не удалось разобрать gviz-ответ');
    const json = JSON.parse(m[0]);
    const rows = ((json.table || {}).rows || []).map(r =>
      (r.c || []).map(c => (c && c.v != null) ? String(c.v) : ''));
    return parseRows(rows);
  }

  async function loadData() {
    try {
      return parseRows(parseCsv(await fetchText(csvUrl())));
    } catch (e) {
      console.warn('CSV-эндпоинт недоступен, пробую gviz:', e);
      return parseRows(parseGviz(await fetchText(gvizUrl())));
    }
  }

  return { SHEET_ID, loadData, parseCsv, parseRows, buildStandIndex, splitName };
})();
