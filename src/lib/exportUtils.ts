import * as XLSX from 'xlsx';
import { CommissionRecord } from '../types';

export const formatDateBr = (d?: string) => {
  if (!d) return '';
  if (d.includes('/')) return d;
  const parts = d.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return d;
};

export const formatCurrencyBr = (val?: number) => {
  if (val === undefined || val === null || isNaN(val)) return '0,00';
  return val.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const cleanClubeAndAtleta = (clube?: string, atleta?: string, clienteNome?: string) => {
  let finalClube = (clube || '').trim();
  let finalAtleta = (atleta || '').trim();

  if ((!finalClube || finalClube === '-' || finalClube.toLowerCase() === 'não informado') && clienteNome) {
    if (clienteNome.includes(' - ')) {
      const parts = clienteNome.split(' - ');
      finalClube = parts[0].trim();
      if (!finalAtleta || finalAtleta === '-') {
        finalAtleta = parts.slice(1).join(' - ').trim();
      }
    } else {
      finalClube = clienteNome.trim();
    }
  }

  if (!finalClube) finalClube = '-';
  if (!finalAtleta) finalAtleta = '-';

  return { clube: finalClube, atleta: finalAtleta };
};

export const GOOGLE_SHEETS_HEADERS = [
  "DATA",
  "VALOR MMB",
  "Clube",
  "Atleta",
  "Tipo de contrato",
  "NF",
  "Parcelas",
  "Pagamento",
  "PAGO OU NÃO",
  "Data do contrato",
  "OBS"
];

export const generateSheetsRows = (records: CommissionRecord[]) => {
  return records.map(rec => {
    const { clube, atleta } = cleanClubeAndAtleta(rec.clube, rec.atleta, rec.clienteNome);
    const nfDisplay =
      rec.numeroNF && rec.numeroNF !== '-' && rec.numeroNF !== 'Não emitida'
        ? rec.numeroNF
        : rec.statusNF === 'Emitida'
          ? 'NF Emitida'
          : rec.statusNF === 'Cancelada'
            ? 'Cancelada'
            : rec.statusNF === 'Não autorizada'
              ? 'Não autorizada'
              : 'Não emitida';
    return [
      formatDateBr(rec.dataVencimentoNF),
      formatCurrencyBr(rec.valorComissao),
      clube,
      atleta,
      rec.tipoContrato || rec.servicoDescricao || 'Intermediação',
      nfDisplay,
      `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`,
      rec.dataPagamento ? formatDateBr(rec.dataPagamento) : (rec.statusPagamento === 'Pago' ? 'Pago' : 'Pendente'),
      rec.pagoOuNao || (rec.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO'),
      formatDateBr(rec.dataContrato || rec.criadoEm?.split('T')[0]),
      (rec.observacoes || '').replace(/[\r\n\t]/g, ' ')
    ];
  });
};

/**
 * Copies text to clipboard with textarea + execCommand fallback so it works
 * reliably on iOS Safari, iPadOS, and embedded preview iframes.
 */
const copyTextToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch (err) {
    console.error('Erro ao copiar para área de transferência:', err);
    return false;
  }
};

/**
 * Generates Tab-Separated Values (TSV) to copy directly to clipboard.
 * When pasted into cell A1 of Google Sheets, all columns populate automatically!
 * Includes headers so pasting at cell A1 overwrites the entire table cleanly without duplicates.
 */
export const copyDataToClipboardForSheets = async (records: CommissionRecord[]): Promise<boolean> => {
  const rows = generateSheetsRows(records);
  const tsvContent = [
    GOOGLE_SHEETS_HEADERS.join('\t'),
    ...rows.map(row => row.join('\t'))
  ].join('\n');
  return copyTextToClipboard(tsvContent);
};

/**
 * Copies ONLY data rows without headers (useful for appending rows at the end of a sheet)
 */
export const copyRowsOnlyToClipboardForSheets = async (records: CommissionRecord[]): Promise<boolean> => {
  const rows = generateSheetsRows(records);
  const tsvContent = rows.map(row => row.join('\t')).join('\n');
  return copyTextToClipboard(tsvContent);
};

/**
 * Downloads a clean .xlsx file compatible with Google Sheets & Excel
 * containing ONLY the provided records in the exact master-sheet column order (A:K).
 */
export const downloadGoogleSheetsXlsx = (
  records: CommissionRecord[],
  filename: string = 'Lancamentos_Novos_MMB_Sports.xlsx',
  includeHeaders: boolean = true
) => {
  const rows = generateSheetsRows(records);
  const matrix = includeHeaders ? [GOOGLE_SHEETS_HEADERS, ...rows] : rows;
  const worksheet = XLSX.utils.aoa_to_sheet(matrix);
  worksheet['!cols'] = [
    { wch: 13 }, // DATA
    { wch: 15 }, // VALOR MMB
    { wch: 24 }, // Clube
    { wch: 24 }, // Atleta
    { wch: 24 }, // Tipo de contrato
    { wch: 15 }, // NF
    { wch: 10 }, // Parcelas
    { wch: 14 }, // Pagamento
    { wch: 14 }, // PAGO OU NÃO
    { wch: 16 }, // Data do contrato
    { wch: 36 }, // OBS
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Novos Lancamentos');
  XLSX.writeFile(workbook, filename);
};

/**
 * Downloads a UTF-8 CSV file with BOM (\uFEFF) compatible with Google Sheets & Excel
 */
export const downloadGoogleSheetsCsv = (records: CommissionRecord[], filename: string = 'Comissoes_MMB_Sports_GoogleSheets.csv') => {
  const rows = generateSheetsRows(records);
  const csvRows = [
    GOOGLE_SHEETS_HEADERS.map(h => `"${h.replace(/"/g, '""')}"`).join(';'),
    ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';'))
  ];

  const csvString = '\uFEFF' + csvRows.join('\r\n');
  const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const APPS_SCRIPT_TWO_WAY_CODE = `function doGet(e) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetName = (e && e.parameter && e.parameter.sheetName) ? e.parameter.sheetName : "";
    var sheet = sheetName ? (ss.getSheetByName(sheetName) || ss.getSheets()[0]) : ss.getSheets()[0];

    if (e && e.parameter && e.parameter.action === "read") {
      var lastRow = sheet.getLastRow();
      var lastCol = Math.max(sheet.getLastColumn(), 13);
      var values = lastRow > 0 ? sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues() : [];
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        action: "read",
        version: "3.1",
        sheetName: sheet.getName(),
        rowCount: Math.max(0, lastRow - 1),
        rows: values
      })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      version: "3.1",
      message: "Integração MMB Sports 2-Vias Incremental Ativa (com DATA_INSERCAO)!",
      sheetName: sheet.getName()
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

function normalizeText_(s) {
  return String(s || "").toLowerCase()
    .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "").trim();
}

function parseValCents_(v) {
  if (typeof v === "number" && !isNaN(v)) return Math.round(v * 100);
  var s = String(v || "").replace(/R\\$|US\\$|BRL|\\s/gi, "").replace(/[^0-9,.-]/g, "");
  if (!s) return 0;
  if (s.indexOf(",") !== -1 && s.indexOf(".") !== -1) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (s.indexOf(",") !== -1) {
    s = s.replace(",", ".");
  } else if (/^-?\\d{1,3}(\\.\\d{3})+$/.test(s)) {
    s = s.replace(/\\./g, "");
  }
  var n = parseFloat(s);
  return isNaN(n) ? 0 : Math.round(n * 100);
}

function parseMonthKey_(v) {
  var s = String(v || "").trim();
  var br = s.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{2,4})$/);
  if (br) {
    var y = br[3].length === 2 ? "20" + br[3] : br[3];
    var m = br[2].length === 1 ? "0" + br[2] : br[2];
    return y + "-" + m;
  }
  var iso = s.match(/^(\\d{4})-(\\d{2})/);
  return iso ? iso[1] + "-" + iso[2] : "";
}

function parseParcKey_(v) {
  var m = String(v || "").match(/(\\d+)\\s*(?:de|\\/)\\s*(\\d+)/i);
  return m ? (parseInt(m[1], 10) + "/" + parseInt(m[2], 10)) : "1/1";
}

function buildStrictFp_(r) {
  return parseMonthKey_(r[0]) + "|" + parseValCents_(r[1]) + "|" +
    normalizeText_(r[2]) + "|" + normalizeText_(r[3]) + "|" +
    parseParcKey_(r[6]) + "|" + normalizeText_(r[4]);
}

function buildNaturalFp_(r) {
  return parseMonthKey_(r[0]) + "|" + normalizeText_(r[2]) + "|" +
    normalizeText_(r[3]) + "|" + parseParcKey_(r[6]);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "error",
        message: "Não clique no botão 'Executar' no editor. O script funciona automaticamente via App."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    lock.waitLock(15000);

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var data = JSON.parse(e.postData.contents);
    var sheet = (data.sheetName && ss.getSheetByName(data.sheetName)) ? ss.getSheetByName(data.sheetName) : ss.getSheets()[0];

    var headers = data.headers || ["DATA","VALOR MMB","Clube","Atleta","Tipo de contrato","NF","Parcelas","Pagamento","PAGO OU NÃO","Data do contrato","OBS","ID_APP","DATA_INSERCAO"];
    var numCols = Math.max(headers.length, 13);

    // Ensure header row without touching existing titles A1:K1
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    } else {
      if (!sheet.getRange(1, 12).getValue()) sheet.getRange(1, 12).setValue("ID_APP");
      if (!sheet.getRange(1, 13).getValue()) sheet.getRange(1, 13).setValue("DATA_INSERCAO");
    }

    var normalizeRow = function(r) {
      var rowCopy = [];
      for (var c = 0; c < numCols; c++) {
        rowCopy.push(r[c] !== undefined && r[c] !== null ? r[c] : "");
      }
      return rowCopy;
    };

    var action = data.action || "upsert";

    // DELETE single row by ID_APP or unique strict fingerprint
    if (action === "delete") {
      var delId = String(data.id || "").trim();
      var delLastRow = sheet.getLastRow();
      if (delLastRow <= 1) {
        return ContentService.createTextOutput(JSON.stringify({ status: "success", action: "delete", deleted: 0 })).setMimeType(ContentService.MimeType.JSON);
      }
      var delValues = sheet.getRange(2, 1, delLastRow - 1, Math.max(sheet.getLastColumn(), 12)).getDisplayValues();
      var delFp = data.row ? buildStrictFp_(data.row) : "";
      var foundIdx = -1;
      for (var d = 0; d < delValues.length; d++) {
        if (delId && String(delValues[d][11] || "").trim() === delId) {
          foundIdx = d;
          break;
        }
      }
      if (foundIdx === -1 && delFp) {
        var matches = [];
        for (var d2 = 0; d2 < delValues.length; d2++) {
          if (buildStrictFp_(delValues[d2]) === delFp) matches.push(d2);
        }
        if (matches.length === 1) foundIdx = matches[0];
      }
      if (foundIdx !== -1) {
        sheet.deleteRow(foundIdx + 2);
        SpreadsheetApp.flush();
        return ContentService.createTextOutput(JSON.stringify({ status: "success", action: "delete", deleted: 1, sheetName: sheet.getName() })).setMimeType(ContentService.MimeType.JSON);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: "success", action: "delete", deleted: 0, sheetName: sheet.getName() })).setMimeType(ContentService.MimeType.JSON);
    }

    var rows = Array.isArray(data.rows) ? data.rows : [];
    if (rows.length === 0) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        action: action,
        added: 0,
        updated: 0,
        skipped: 0,
        sheetName: sheet.getName()
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // APPEND only new rows
    if (action === "append") {
      var startRow = sheet.getLastRow() + 1;
      var appendOnly = rows.map(normalizeRow);
      sheet.getRange(startRow, 1, appendOnly.length, numCols).setValues(appendOnly);
      SpreadsheetApp.flush();
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        action: "append",
        added: appendOnly.length,
        updated: 0,
        skipped: 0,
        sheetName: sheet.getName()
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // INCREMENTAL UPSERT (default): NEVER wipes the sheet!
    var curLastRow = sheet.getLastRow();
    var existing = curLastRow > 1
      ? sheet.getRange(2, 1, curLastRow - 1, Math.max(sheet.getLastColumn(), 13)).getDisplayValues()
      : [];

    var usedRows = {};
    var added = 0;
    var updated = 0;
    var skipped = 0;
    var toAppend = [];

    for (var i = 0; i < rows.length; i++) {
      var incoming = normalizeRow(rows[i]);
      var incId = String(incoming[11] || "").trim();
      var incStrict = buildStrictFp_(incoming);
      var incNat = buildNaturalFp_(incoming);

      var matchIdx = -1;
      for (var j = 0; j < existing.length; j++) {
        if (usedRows[j]) continue;
        if (incId && String(existing[j][11] || "").trim() === incId) { matchIdx = j; break; }
      }
      if (matchIdx === -1) {
        for (var j2 = 0; j2 < existing.length; j2++) {
          if (usedRows[j2]) continue;
          if (buildStrictFp_(existing[j2]) === incStrict) { matchIdx = j2; break; }
        }
      }
      if (matchIdx === -1) {
        var natMatches = [];
        for (var j3 = 0; j3 < existing.length; j3++) {
          if (usedRows[j3]) continue;
          if (buildNaturalFp_(existing[j3]) === incNat) natMatches.push(j3);
        }
        if (natMatches.length === 1) matchIdx = natMatches[0];
      }

      if (matchIdx !== -1) {
        usedRows[matchIdx] = true;
        var ex = existing[matchIdx];
        var isColILink = /^(https?:\\/\\/|www\\.|drive\\.google\\.|docs\\.google\\.)/i.test(String(ex[8] || "").trim());
        var normOpt = function(val, defs) {
          var k = normalizeText_(val);
          return (!k || defs.indexOf(k) !== -1) ? "" : k;
        };
        var exVal = parseValCents_(ex[1]);
        var incVal = parseValCents_(incoming[1]);
        var valDiff = (exVal !== incVal) && !(exVal > 0 && incVal === 0);
        var nfDiff = normOpt(ex[5], ["naoemitida", "pendente", "semnf"]) !== normOpt(incoming[5], ["naoemitida", "pendente", "semnf"]);
        var pagDiff = normOpt(ex[7], ["pendente", "aguardando", "naopago"]) !== normOpt(incoming[7], ["pendente", "aguardando", "naopago"]);
        var colIDiff = !isColILink && (normOpt(ex[8], ["nao", "naopago", "pendente"]) !== normOpt(incoming[8], ["nao", "naopago", "pendente"]));
        var contentSame = !valDiff &&
          parseMonthKey_(ex[0]) === parseMonthKey_(incoming[0]) &&
          normalizeText_(ex[2]) === normalizeText_(incoming[2]) &&
          normalizeText_(ex[3]) === normalizeText_(incoming[3]) &&
          normalizeText_(ex[4]) === normalizeText_(incoming[4]) &&
          parseParcKey_(ex[6]) === parseParcKey_(incoming[6]) &&
          !nfDiff && !pagDiff && !colIDiff &&
          String(ex[10] || "").trim() === String(incoming[10] || "").trim();

        if (contentSame) {
          if (!String(ex[11] || "").trim() && incId) {
            sheet.getRange(matchIdx + 2, 12).setValue(incId);
          }
          if (!String(ex[12] || "").trim() && String(incoming[12] || "").trim()) {
            sheet.getRange(matchIdx + 2, 13).setValue(incoming[12]);
          }
          skipped++;
        } else {
          if (exVal > 0 && incVal === 0) incoming[1] = ex[1];
          if (isColILink) incoming[8] = ex[8];
          if (String(ex[12] || "").trim()) incoming[12] = ex[12];
          var updRange = sheet.getRange(matchIdx + 2, 1, 1, numCols);
          sheet.getRange(matchIdx + 2, 7).setNumberFormat("@");
          updRange.setValues([incoming]);
          updated++;
        }
      } else {
        toAppend.push(incoming);
      }
    }

    if (toAppend.length > 0) {
      var appendStart = sheet.getLastRow() + 1;
      sheet.getRange(appendStart, 7, toAppend.length, 1).setNumberFormat("@");
      sheet.getRange(appendStart, 1, toAppend.length, numCols).setValues(toAppend);
      added = toAppend.length;
    }

    SpreadsheetApp.flush();

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      action: "upsert",
      added: added,
      updated: updated,
      skipped: skipped,
      sheetName: sheet.getName()
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}`;
