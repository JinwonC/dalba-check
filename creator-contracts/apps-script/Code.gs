/**
 * d'Alba Creator Contracts → Google bridge.
 *
 * Lets the contracts site
 *   (1) email a manager (fallback when they have no staff account),
 *   (2) add rows to the work-request sheet (stamp requests, transfer requests),
 *   (3) put the creator-signed PDF in a Google Drive folder and return its link,
 *   (4) read the upload log (유/무가 성과 트래킹) and add marketing-cost rows to
 *       the company marketing board (전사 마케팅비 관리보드 → 북미유럽).
 *
 * Setup: open the work-request sheet → Extensions → Apps Script → paste this
 * file → fill in KEY → run "authorize" once → Deploy →
 * Manage deployments → Edit → New version (keeps the same web app URL).
 */
const KEY = 'PASTE_THE_KEY_HERE';
const SHEET_ID = '1Xmrzo8JR-73v2HGIehXHVl79ytnsI8TfNqdgxGG-UqI';
const TAB = 'test';
const ALLOWED_DOMAINS = ['dalbausa.com', 'dalba.com'];
// Where contract folders are created. Leave empty and the script makes a folder
// with the name below in this account's Drive the first time it is needed.
const DRIVE_PARENT = '';
const DRIVE_FOLDER_NAME = '크리에이터 계약서 (Creator Contracts)';
// Upload log and marketing board. The account that deploys this script must be
// able to open the first and edit the second.
const AF_SHEET_ID = '1JFq6m2-rvSpiGKQsTpr91Hj-RckHpqFfEl_BLkQI_hs';
const AF_TAB = '유/무가 성과 트래킹 (GMV)';
const BOARD_SHEET_ID = '1VyGUSs6pGCpkd6ACExiAtDPuW7n8ElgcStNDeSFrgjU';
const BOARD_TAB = '북미유럽';

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return out({ ok: false, error: 'bad request' });
  }
  if (body.key !== KEY) return out({ ok: false, error: 'unauthorized' });
  try {
    if (body.action === 'ping') {
      return out({ ok: true, drive: driveReady() });
    } else if (body.action === 'email') {
      const domain = String(body.to || '').toLowerCase().split('@')[1];
      if (ALLOWED_DOMAINS.indexOf(domain) === -1) throw new Error('recipient not allowed');
      MailApp.sendEmail({ to: body.to, subject: body.subject, htmlBody: body.html, name: "d'Alba Creator Contracts" });
    } else if (body.action === 'row') {
      const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
      if (!sheet) throw new Error('tab not found: ' + TAB);
      // No. (left blank) / 요청일 / 요청자 / 요청내용 / 요청 업무 내용 / 요청 폴더 링크
      sheet.appendRow(['', body.date, body.requester, body.kind, body.text, body.folder]);
    } else if (body.action === 'upload') {
      // One folder per contract; uploading again replaces the file of the same name.
      const parent = parentFolder();
      const found = parent.getFoldersByName(body.folderName);
      const folder = found.hasNext() ? found.next() : parent.createFolder(body.folderName);
      const old = folder.getFilesByName(body.fileName);
      while (old.hasNext()) old.next().setTrashed(true);
      folder.createFile(Utilities.newBlob(Utilities.base64Decode(body.data), 'application/pdf', body.fileName));
      // Empty sub-folders the site asks for (e.g. "날인" for the stamped copy finance adds).
      (body.subfolders || []).forEach(function (name) {
        if (name && !folder.getFoldersByName(name).hasNext()) folder.createFolder(name);
      });
      return out({ ok: true, url: folder.getUrl() });
    } else if (body.action === 'afList') {
      // Columns A–H: 핸들 / 회차 / 비용 / PAID·NON_PAID / 담당자 / 제품 / 날짜 / 링크
      const sheet = SpreadsheetApp.openById(AF_SHEET_ID).getSheetByName(AF_TAB);
      if (!sheet) throw new Error('tab not found: ' + AF_TAB);
      const last = lastFilledRow(sheet);
      const rows = last < 2 ? [] : sheet.getRange(2, 1, last - 1, 8).getDisplayValues();
      return out({ ok: true, rows: rows });
    } else if (body.action === 'afPreview') {
      // Where the next rows would go, and rows already on the board for the same creator and month.
      const sheet = boardSheet();
      const last = lastFilledRow(sheet);
      return out({ ok: true, next: last + 1, similar: boardSimilar(sheet, last, body.items || []) });
    } else if (body.action === 'afRequest') {
      const items = body.rows || [];
      if (!items.length || items.length > 60) throw new Error('1 to 60 rows at a time');
      const lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try {
        const sheet = boardSheet();
        const first = lastFilledRow(sheet) + 1;
        // I–N hold the board's own formulas (codes, rate, KRW, week); only A–H and O are written.
        const values = items.map(function (r) {
          const d = String(r.date).split('-');
          return [r.name, new Date(Number(d[0]), Number(d[1]) - 1, Number(d[2])), r.item || 'PPL 컨텐츠 등', r.channel, r.payee, r.currency || 'USD', Number(r.amount), r.note];
        });
        // The board only has spare rows and I–N formulas a little way past its last entry; add what is missing.
        const short = first + values.length - 1 - sheet.getMaxRows();
        if (short > 0) sheet.insertRowsAfter(sheet.getMaxRows(), short);
        const has = sheet.getRange(first, 9, values.length, 1).getFormulas();
        for (let i = 0; i < has.length; i++) {
          if (has[i][0]) continue;
          let src = first + i - 1;
          while (src > 2 && !sheet.getRange(src, 9).getFormula()) src--;
          const n = values.length - i;
          sheet.getRange(src, 1, 1, 15).copyTo(sheet.getRange(first + i, 1, n, 15), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
          sheet.getRange(src, 1, 1, 15).copyTo(sheet.getRange(first + i, 1, n, 15), SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
          sheet.getRange(src, 9, 1, 6).copyTo(sheet.getRange(first + i, 9, n, 6), SpreadsheetApp.CopyPasteType.PASTE_FORMULA, false);
          break;
        }
        sheet.getRange(first, 1, values.length, 8).setValues(values);
        sheet.getRange(first, 15, values.length, 1).setValues(items.map(function (r) { return [r.group || '']; }));
        SpreadsheetApp.flush();
        const back = sheet.getRange(first, 1, values.length, 15).getDisplayValues();
        return out({ ok: true, first: first, rows: back });
      } finally {
        lock.releaseLock();
      }
    } else {
      throw new Error('unknown action');
    }
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function folderId(linkOrId) {
  const m = String(linkOrId).match(/folders\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : String(linkOrId).trim();
}

/** The folder that holds one sub-folder per contract; created on first use if DRIVE_PARENT is empty. */
function parentFolder() {
  if (DRIVE_PARENT) return DriveApp.getFolderById(folderId(DRIVE_PARENT));
  const found = DriveApp.getRootFolder().getFoldersByName(DRIVE_FOLDER_NAME);
  return found.hasNext() ? found.next() : DriveApp.getRootFolder().createFolder(DRIVE_FOLDER_NAME);
}

function driveReady() {
  try {
    return parentFolder().getUrl();
  } catch (err) {
    return false;
  }
}

function boardSheet() {
  const sheet = SpreadsheetApp.openById(BOARD_SHEET_ID).getSheetByName(BOARD_TAB);
  if (!sheet) throw new Error('tab not found: ' + BOARD_TAB);
  return sheet;
}

/** Last row with something in column A (rows below it may hold only formulas). */
function lastFilledRow(sheet) {
  const max = sheet.getLastRow();
  if (max < 1) return 0;
  const col = sheet.getRange(1, 1, max, 1).getDisplayValues();
  for (let i = col.length - 1; i >= 0; i--) if (String(col[i][0]).trim()) return i + 1;
  return 0;
}

/** For each {payee, month: 'YYYY-MM'}: board rows (among the last 4000) naming that creator in the same month. */
function boardSimilar(sheet, last, items) {
  if (!items.length || last < 2) return [];
  const from = Math.max(2, last - 3999);
  const rows = sheet.getRange(from, 1, last - from + 1, 8).getDisplayValues();
  return items.map(function (it) {
    const h = String(it.payee || '').toLowerCase();
    const found = [];
    if (h) rows.forEach(function (r, i) {
      if (String(r[1]).slice(0, 7) !== it.month) return;
      const text = (r[4] + ' ' + r[7]).toLowerCase();
      const at = text.indexOf(h);
      if (at === -1) return;
      const before = at ? text.charAt(at - 1) : ' ';
      const after = text.charAt(at + h.length) || ' ';
      if (/[a-z0-9_.]/.test(before) || /[a-z0-9.]/.test(after)) return;
      found.push({ row: from + i, date: r[1], name: r[0], amount: String(r[6]).trim(), note: r[7] });
    });
    return found.slice(0, 20);
  });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Run this once from the editor (Run ▶) to grant mail, sheet and Drive permissions. */
function authorize() {
  SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  MailApp.getRemainingDailyQuota();
  Logger.log('Drive folder: ' + parentFolder().getUrl());
  Logger.log('Upload log rows: ' + lastFilledRow(SpreadsheetApp.openById(AF_SHEET_ID).getSheetByName(AF_TAB)));
  Logger.log('Marketing board next row: ' + (lastFilledRow(boardSheet()) + 1));
}
