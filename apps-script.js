/**
 * YBA Станды — Apps Script для записи правок в Google-таблицу.
 *
 * КАК ИСПОЛЬЗОВАТЬ:
 * 1. Откройте свою Google-таблицу.
 * 2. Расширения → Apps Script.
 * 3. Удалите весь код и вставьте этот целиком.
 * 4. Сохраните (💾).
 * 5. Развернуть → Новое развёртывание.
 * 6. Выберите тип: "Веб-приложение".
 * 7. "Кто имеет доступ": "Все".
 * 8. Развернуть, скопируйте URL веб-приложения.
 * 9. Вставьте URL на сайте: ⚙️ → "URL Apps Script" → «Проверить» → «Сохранить».
 *
 * ОПЕРАЦИИ (POST, JSON в теле запроса):
 * - move:   { op:'move', stand, from, to, author }  — перенос станда
 * - add:    { op:'add', stand, account, author }    — добавление станда
 * - delete: { op:'delete', stand, account, author } — удаление станда
 *
 * ПРОВЕРКА (GET): ?callback=fn — JSONP-ответ fn({ok:true,...}) для кнопки «Проверить»;
 * без callback — обычный JSON.
 *
 * ФОРМАТ ЖУРНАЛА (под строкой-маркером JOURNAL_START):
 * Журнал правок (автоматически)
 * дата | действие | станд | откуда → куда | автор   (колонки A–E)
 * Новые записи добавляются сверху, сразу под строку-заголовок.
 */

var SHEET_ID = '1gTA8LKV_sUz1gP-Ps04_oqbV5v8foUJc-C-q6D1uxvU';
var JOURNAL_MARKER = 'JOURNAL_START';
var JOURNAL_HEADER = 'Журнал правок (автоматически)';

/* ===== HTTP ===== */

function doGet(e) {
  var payload = {
    ok: true,
    message: 'Apps Script работает',
    time: new Date().toISOString()
  };
  // JSONP: сайт проверяет URL через <script> (обычный fetch упрётся в CORS)
  var cb = e && e.parameter && e.parameter.callback;
  if (cb && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(cb)) {
    return ContentService
      .createTextOutput(cb + '(' + JSON.stringify(payload) + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return jsonOut(payload);
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var op = body.op;

    var ss = SpreadsheetApp.openById(SHEET_ID);
    var sheet = ss.getSheets()[0];
    var data = sheet.getDataRange().getValues();

    if (op === 'move') {
      return handleMove(sheet, data, body);
    } else if (op === 'add') {
      return handleAdd(sheet, data, body);
    } else if (op === 'delete') {
      return handleDelete(sheet, data, body);
    } else {
      return jsonOut({ ok: false, error: 'Неизвестная операция: ' + op });
    }
  } catch (err) {
    return jsonOut({ ok: false, error: 'Ошибка: ' + err.message });
  }
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ===== Поиск по листу =====
   data — массив строк листа (getDataRange().getValues()), 0-based.
   0-based индекс i соответствует строке i + 1 на листе.
   Строки журнала (под маркером JOURNAL_START) в поиске не участвуют:
   limit — 0-based индекс маркера, дальше которого сканирование не идёт. */

/** 0-based индекс строки-маркера журнала, или -1 если маркера нет. */
function findMarkerIndex(data) {
  for (var i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() === JOURNAL_MARKER) return i;
  }
  return -1;
}

/** Пустая ли строка (пусто в A, B и C). */
function isRowEmpty(row) {
  return !row[0] && !row[1] && !row[2];
}

/**
 * 1-based номер последней строки группы аккаунта, или -1 если аккаунт не найден.
 * limit — 0-based индекс маркера журнала (или data.length, если маркера нет).
 */
function findGroupEndRow(data, limit, account) {
  var currentAccount = null;
  for (var i = 0; i < limit; i++) {
    if (data[i][0]) currentAccount = String(data[i][0]).trim();
    if (currentAccount === account) {
      var j = i;
      while (j + 1 < limit && !isRowEmpty(data[j + 1])) j++;
      return j + 1; // 0-based индекс j → 1-based номер строки j + 1
    }
  }
  return -1;
}

/** 0-based индекс строки станда в группе аккаунта, или -1 если не найден. */
function findStandIndex(data, limit, account, stand) {
  var currentAccount = null;
  for (var i = 0; i < limit; i++) {
    var row = data[i];
    if (row[0]) currentAccount = String(row[0]).trim();
    if (currentAccount === account && String(row[1] || '').trim() === stand) {
      return i;
    }
  }
  return -1;
}

/**
 * Убрать станд из строки rowIndex (0-based).
 * Если станд записан в строке с ником (колонка A) — очищаем только колонку B,
 * чтобы не потерять ник и остальные станды аккаунта; иначе удаляем строку.
 */
function removeStandAt(sheet, data, rowIndex) {
  if (data[rowIndex][0]) {
    sheet.getRange(rowIndex + 1, 2).clearContent();
  } else {
    sheet.deleteRow(rowIndex + 1);
  }
}

/**
 * 1-based номер строки, куда вставить первую строку новой группы аккаунта:
 * перед маркером журнала (limit = его 0-based индекс), иначе — после последней строки.
 */
function newGroupFirstRow(data, limit) {
  if (limit < data.length) return limit + 1; // строка маркера → новая группа перед ним
  return data.length + 1;                     // после последней строки листа
}

/** Вставить count строк так, чтобы они заняли позиции firstRow .. firstRow + count - 1 (1-based). */
function insertRowsAt(sheet, firstRow, count) {
  if (firstRow <= 1) {
    for (var k = 0; k < count; k++) sheet.insertRowBefore(1);
  } else {
    sheet.insertRowsAfter(firstRow - 1, count);
  }
}

/* ===== Операции ===== */

/**
 * Перенос станда из аккаунта from в аккаунт to.
 */
function handleMove(sheet, data, body) {
  var stand = (body.stand || '').trim();
  var from = (body.from || '').trim();
  var to = (body.to || '').trim();
  var author = (body.author || 'неизвестный').trim();

  if (!stand || !from || !to) {
    return jsonOut({ ok: false, error: 'Не заполнены станд, откуда или куда' });
  }
  if (from === to) {
    return jsonOut({ ok: false, error: 'Аккаунты «откуда» и «куда» совпадают' });
  }

  var markerIdx = findMarkerIndex(data);
  var limit = markerIdx === -1 ? data.length : markerIdx;

  // Строка станда в аккаунте from
  var standRow = findStandIndex(data, limit, from, stand);
  if (standRow === -1) {
    return jsonOut({ ok: false, error: 'Станд "' + stand + '" не найден в аккаунте "' + from + '"' });
  }

  // Убираем станд из from
  removeStandAt(sheet, data, standRow);

  // Перечитываем лист: после удаления строки нумерация сдвинулась
  data = sheet.getDataRange().getValues();
  markerIdx = findMarkerIndex(data);
  limit = markerIdx === -1 ? data.length : markerIdx;

  // Конец группы to
  var toGroupEnd = findGroupEndRow(data, limit, to);

  if (toGroupEnd === -1) {
    // Аккаунта to ещё нет — создаём новую группу перед журналом (или в конце листа)
    var first = newGroupFirstRow(data, limit);
    insertRowsAt(sheet, first, 2);
    sheet.getRange(first, 1).setValue(to);
    sheet.getRange(first + 1, 2).setValue(stand);
  } else {
    // Вставляем станд сразу после последней строки группы
    sheet.insertRowsAfter(toGroupEnd, 1);
    sheet.getRange(toGroupEnd + 1, 2).setValue(stand);
  }

  writeJournal(sheet, 'перенос', stand, from, to, author);

  return jsonOut({
    ok: true,
    message: 'Станд "' + stand + '" перенесен из "' + from + '" в "' + to + '"'
  });
}

/**
 * Добавление станда в аккаунт.
 */
function handleAdd(sheet, data, body) {
  var stand = (body.stand || '').trim();
  var account = (body.account || '').trim();
  var author = (body.author || 'неизвестный').trim();

  if (!stand || !account) {
    return jsonOut({ ok: false, error: 'Не заполнены станд или аккаунт' });
  }

  var markerIdx = findMarkerIndex(data);
  var limit = markerIdx === -1 ? data.length : markerIdx;

  var groupEnd = findGroupEndRow(data, limit, account);

  if (groupEnd === -1) {
    // Аккаунта ещё нет — создаём новую группу перед журналом (или в конце листа)
    var first = newGroupFirstRow(data, limit);
    insertRowsAt(sheet, first, 2);
    sheet.getRange(first, 1).setValue(account);
    sheet.getRange(first + 1, 2).setValue(stand);
  } else {
    // Вставляем станд сразу после последней строки группы
    sheet.insertRowsAfter(groupEnd, 1);
    sheet.getRange(groupEnd + 1, 2).setValue(stand);
  }

  writeJournal(sheet, 'добавление', stand, null, account, author);

  return jsonOut({
    ok: true,
    message: 'Станд "' + stand + '" добавлен в аккаунт "' + account + '"'
  });
}

/**
 * Удаление станда из аккаунта.
 */
function handleDelete(sheet, data, body) {
  var stand = (body.stand || '').trim();
  var account = (body.account || '').trim();
  var author = (body.author || 'неизвестный').trim();

  if (!stand || !account) {
    return jsonOut({ ok: false, error: 'Не заполнены станд или аккаунт' });
  }

  var markerIdx = findMarkerIndex(data);
  var limit = markerIdx === -1 ? data.length : markerIdx;

  var standRow = findStandIndex(data, limit, account, stand);
  if (standRow === -1) {
    return jsonOut({ ok: false, error: 'Станд "' + stand + '" не найден в аккаунте "' + account + '"' });
  }

  removeStandAt(sheet, data, standRow);

  writeJournal(sheet, 'удаление', stand, account, null, author);

  return jsonOut({
    ok: true,
    message: 'Станд "' + stand + '" удален из аккаунта "' + account + '"'
  });
}

/* ===== Журнал ===== */

/**
 * Записать строку в журнал — сразу под заголовок «Журнал правок (автоматически)».
 * Формат: дата | действие | станд | откуда → куда | автор (колонки A–E).
 */
function writeJournal(sheet, action, stand, from, to, author) {
  var data = sheet.getDataRange().getValues();
  var markerIdx = findMarkerIndex(data);
  var markerRow, headerRow;

  if (markerIdx === -1) {
    // Маркера ещё нет — создаём «маркер + заголовок» в конце листа
    var lastRow = data.length;
    sheet.insertRowsAfter(lastRow, 2);
    sheet.getRange(lastRow + 1, 1).setValue(JOURNAL_MARKER);
    sheet.getRange(lastRow + 2, 1).setValue(JOURNAL_HEADER);
    markerRow = lastRow + 1;
    headerRow = lastRow + 2;
  } else {
    markerRow = markerIdx + 1; // 1-based строка маркера
    headerRow = markerRow + 1;
    var hasHeader = markerIdx + 1 < data.length &&
      /^журнал правок/i.test(String(data[markerIdx + 1][0] || ''));
    if (!hasHeader) {
      // Заголовка нет — вставляем сразу после маркера
      sheet.insertRowsAfter(markerRow, 1);
      sheet.getRange(headerRow, 1).setValue(JOURNAL_HEADER);
    }
  }

  var date = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd.MM.yyyy HH:mm');
  var route = from ? (from + ' → ' + (to || '—')) : ('— → ' + to);
  var journalRow = [date, action, stand, route, author];

  // Новая запись — сразу под заголовком (свежие сверху)
  sheet.insertRowsAfter(headerRow, 1);
  sheet.getRange(headerRow + 1, 1, 1, journalRow.length).setValues([journalRow]);
}
