/* YBA Станды — загрузка и парсинг данных из публичной Google-таблицы.
   Формат: колонка A — ник аккаунта (только в первой строке группы),
   колонка B — станд/скин, колонка C — заметка. Пустая строка = разделитель групп.
   None/NONE (без учёта регистра) = «нет станда». Станд может стоять и в строке с ником. */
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

  /* ===== Соответствия: аббревиатура/скин -> станд =====
     Ключ — запись, как она стоит в колонке B (регистр не важен).
     Если в колонке стоит только аббревиатура (STW, MIH, TWOH…), показываем
     полное название станда, а аббревиатуру оставляем в скобках.
     Скины (Orasmith, Golden Frieza и т.п.) сюда не входят: у них аббревиатура
     станда уже указана в скобках. */
  const STAND_ALIASES = {
    'stw': 'Shadow The World',
    'mih': 'Made in Heaven',
    'tw': 'The World',
    'twau': 'The World: Ultimate',
    'twoh': 'The World Over Heaven',
    'sp': 'Star Platinum',
    'sc': 'Silver Chariot',
    'scr': 'Silver Chariot Requiem',
    'hp': 'Hermit Purple',
    'cd': 'Crazy Diamond',
    'ge': 'Gold Experience',
    'ger': 'Gold Experience Requiem',
    'sf': 'Sticky Fingers',
    'ph': 'Purple Haze',
    'mr': "Magician's Red",
    'hg': 'Hierophant Green',
    'kc': 'King Crimson',
    'kcr': 'King Crimson Requiem',
    'rhcp': 'Red Hot Chili Pepper',
    'th': 'The Hand',
    'wa': 'White Album'
  };

  /* Полное название станда, если запись — известная аббревиатура, иначе null */
  function aliasFor(name) {
    return STAND_ALIASES[String(name).trim().toLowerCase()] || null;
  }

  /* Заменяет «голые» аббревиатуры на полные названия:
     {name:'STW', abbr:''} -> {name:'Shadow The World', abbr:'STW'} */
  function applyAliases(stands) {
    stands.forEach(s => {
      if (s.none || s.abbr) return;
      const full = aliasFor(s.name);
      if (full) { s.abbr = s.name; s.name = full; }
    });
    return stands;
  }

  /* ===== Разбор строк в группы аккаунтов ===== */
  const isExcludedNick = s => /^apple$/i.test(String(s).trim()); // аккаунты, которые не показываем
  const isHiddenNote = s => /lucky\s*arrow/i.test(String(s));    // заметку «Lucky Arrow: N» не показываем
  const JOURNAL_MARKER = 'JOURNAL_START';

  function parseRows(rows) {
    const accounts = [];
    const journal = [];
    let cur = null, last = null, skip = false;
    let inJournal = false;
    rows.forEach((r, idx) => {
      const a = r[0] || '', b = r[1] || '', c = r[2] || '';
      /* Маркер журнала — начинаем парсить журнал */
      if (String(a).trim() === JOURNAL_MARKER) {
        inJournal = true;
        return;
      }
      if (inJournal) {
        /* Служебная строка-заголовок журнала — не запись */
        if (/^журнал правок/i.test(a)) return;
        /* Формат журнала: дата | действие | станд | маршрут | автор */
        if (a || b || c) {
          journal.push({
            date: a,
            action: b,
            stand: c,
            route: r[3] || '',
            author: r[4] || ''
          });
        }
        return;
      }
      if (!a && !b && !c) { cur = null; skip = false; return; }   // пустая строка — конец группы
      /* Первая строка — заголовок таблицы («Никнейм,Стенды/Станды» или только ник), пропускаем */
      if (idx === 0 && (!b ||
        /^(ник|никнейм|nick|nickname|аккаунт|account|игрок|player|юзер|user)$/i.test(a) ||
        /^(стенд|стенды|станд|станды|stand|stands|скин|скины|skin|skins)$/i.test(b))) return;
      if (a) {                                              // новый аккаунт
        if (isExcludedNick(a)) { cur = null; skip = true; return; } // скрытый аккаунт и его строки
        skip = false;
        cur = { nick: a, note: isHiddenNote(c) ? '' : c, stands: [] };
        accounts.push(cur);
        last = cur;
        if (b) cur.stands.push(isNone(b) ? { none: true } : Object.assign({ none: false, raw: b }, splitName(b)));
      } else {
        if (skip) return;                                   // строка скрытого аккаунта
        /* Строка без ника: станд текущего аккаунта; если группы нет (после пустой
           строки) — приписываем последнюю, чтобы данные не терялись молча */
        const t = cur || last;
        if (!t) return;
        if (b) t.stands.push(isNone(b) ? { none: true } : Object.assign({ none: false, raw: b }, splitName(b)));
        if (c && !t.note && !isHiddenNote(c)) t.note = c;
      }
    });
    applyAliases(accounts.flatMap(a => a.stands));
    return { accounts, journal };
  }

  /* ===== Индекс: станд -> аккаунты (для вкладки «Станды») ===== */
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
    return parseRows(rows); // уже возвращает { accounts, journal }
  }

  async function loadData() {
    try {
      return parseRows(parseCsv(await fetchText(csvUrl())));
    } catch (e) {
      console.warn('CSV-эндпоинт недоступен, пробую gviz:', e);
      return parseRows(parseGviz(await fetchText(gvizUrl())));
    }
  }

  return { SHEET_ID, loadData, parseCsv, parseRows, buildStandIndex, splitName, aliasFor, STAND_ALIASES };
})();
