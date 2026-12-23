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
  "Upload contrato CBF",
  "Agente",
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
    const agentesList = (rec.agentes && rec.agentes.length > 0) ? rec.agentes : (rec.captadores || []);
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
      agentesList.filter(Boolean).join(', '),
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
 * containing ONLY the provided records in the exact master-sheet column order (A:L).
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
    { wch: 18 }, // Upload contrato CBF
    { wch: 18 }, // Agente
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
      var lastCol = Math.max(sheet.getLastColumn(), 14);
      var values = lastRow > 0 ? sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues() : [];
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        action: "read",
        version: "3.2",
        sheetName: sheet.getName(),
        rowCount: Math.max(0, lastRow - 1),
        rows: values
      })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      version: "3.2",
      message: "Integração MMB Sports v3.2 ativa (mapeamento dinâmico + incremental)!",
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

function getColMap_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 12);
  var headerRow = sheet.getLastRow() > 0 ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0] : [];
  var norm = headerRow.map(function(c) { return normalizeText_(c); });
  var find = function(fn) {
    for (var i = 0; i < norm.length; i++) {
      if (norm[i] && fn(norm[i])) return i;
    }
    return -1;
  };
  var map = {
    dataVenc: find(function(h) { return h === "data" || h === "datavencimento" || h === "vencimento"; }),
    valor: find(function(h) { return h.indexOf("valormmb") !== -1 || h === "valor" || h.indexOf("comissao") !== -1; }),
    clube: find(function(h) { return h.indexOf("clube") !== -1 || h === "cliente"; }),
    atleta: find(function(h) { return h.indexOf("atleta") !== -1 || h === "jogador"; }),
    tipoContrato: find(function(h) { return h.indexOf("tipodecontrato") !== -1 || h === "tipo"; }),
    nf: find(function(h) { return h === "nf" || h.indexOf("notafiscal") !== -1; }),
    parcelas: find(function(h) { return h.indexOf("parcela") !== -1; }),
    pagamento: find(function(h) { return h === "pagamento" || h === "datapagamento"; }),
    pagoOuNao: find(function(h) { return h.indexOf("pagoounao") !== -1 || h.indexOf("uploadcontratocbf") !== -1 || h.indexOf("contratocbf") !== -1 || h === "pago"; }),
    agente: find(function(h) { return h.indexOf("agente") !== -1 || h.indexOf("captador") !== -1; }),
    dataContrato: find(function(h) { return h.indexOf("datadocontrato") !== -1 || h.indexOf("datacontrato") !== -1; }),
    obs: find(function(h) { return h === "obs" || h.indexOf("observac") === 0; }),
    idApp: find(function(h) { return h === "idapp" || h === "appid"; }),
    dataInsercao: find(function(h) { return h.indexOf("datainsercao") !== -1 || h.indexOf("inseridoem") !== -1; })
  };

  if (map.dataVenc === -1) map.dataVenc = 0;
  if (map.valor === -1) map.valor = 1;
  if (map.clube === -1) map.clube = 2;
  if (map.atleta === -1) map.atleta = 3;
  if (map.tipoContrato === -1) map.tipoContrato = 4;
  if (map.nf === -1) map.nf = 5;
  if (map.parcelas === -1) map.parcelas = 6;
  if (map.pagamento === -1) map.pagamento = 7;
  if (map.pagoOuNao === -1) map.pagoOuNao = 8;
  if (map.dataContrato === -1) map.dataContrato = map.agente >= 0 ? 10 : 9;
  if (map.obs === -1) map.obs = map.agente >= 0 ? 11 : 10;

  var lastUsed = 10;
  for (var i = 0; i < norm.length; i++) {
    if (norm[i] && i > lastUsed) lastUsed = i;
  }
  var known = [map.dataVenc, map.valor, map.clube, map.atleta, map.tipoContrato, map.nf, map.parcelas, map.pagamento, map.pagoOuNao, map.agente, map.dataContrato, map.obs];
  for (var k = 0; k < known.length; k++) {
    if (known[k] > lastUsed) lastUsed = known[k];
  }
  if (map.idApp === -1) { map.idApp = lastUsed + 1; lastUsed = map.idApp; }
  if (map.dataInsercao === -1) { map.dataInsercao = Math.max(lastUsed, map.idApp) + 1; }
  map.totalCols = Math.max(13, map.idApp + 1, map.dataInsercao + 1, lastUsed + 1);
  return map;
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

function buildRowFromRecord_(rec, map) {
  var arr = [];
  for (var c = 0; c < map.totalCols; c++) arr.push("");
  arr[map.dataVenc] = rec.dataVencimento || "";
  arr[map.valor] = rec.valor !== undefined && rec.valor !== null ? rec.valor : 0;
  arr[map.clube] = rec.clube || "-";
  arr[map.atleta] = rec.atleta || "-";
  arr[map.tipoContrato] = rec.tipoContrato || "Intermediação";
  arr[map.nf] = rec.nf || "Não emitida";
  arr[map.parcelas] = rec.parcelas || "1/1";
  arr[map.pagamento] = rec.pagamento || "Pendente";
  arr[map.pagoOuNao] = rec.pagoOuNao || "NÃO";
  if (map.agente >= 0) arr[map.agente] = rec.agente || "";
  arr[map.dataContrato] = rec.dataContrato || "";
  arr[map.obs] = rec.obs || "";
  arr[map.idApp] = rec.id || "";
  arr[map.dataInsercao] = rec.dataInsercao || "";
  return arr;
}

function buildStrictFp_(r, map) {
  return parseMonthKey_(r[map.dataVenc]) + "|" + parseValCents_(r[map.valor]) + "|" +
    normalizeText_(r[map.clube]) + "|" + normalizeText_(r[map.atleta]) + "|" +
    parseParcKey_(r[map.parcelas]) + "|" + normalizeText_(r[map.tipoContrato]) + "|" +
    (map.agente >= 0 ? normalizeText_(r[map.agente]) : "");
}

function buildNaturalFp_(r, map) {
  return parseMonthKey_(r[map.dataVenc]) + "|" + normalizeText_(r[map.clube]) + "|" +
    normalizeText_(r[map.atleta]) + "|" + parseParcKey_(r[map.parcelas]) + "|" +
    (map.agente >= 0 ? normalizeText_(r[map.agente]) : "");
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

    var defaultHeaders = ["DATA","VALOR MMB","Clube","Atleta","Tipo de contrato","NF","Parcelas","Pagamento","Upload contrato CBF","Agente","Data do contrato","OBS","ID_APP","DATA_INSERCAO"];
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, defaultHeaders.length).setValues([defaultHeaders]);
    }
    var map = getColMap_(sheet);
    if (!sheet.getRange(1, map.idApp + 1).getValue()) sheet.getRange(1, map.idApp + 1).setValue("ID_APP");
    if (!sheet.getRange(1, map.dataInsercao + 1).getValue()) sheet.getRange(1, map.dataInsercao + 1).setValue("DATA_INSERCAO");

    var action = data.action || "upsert";

    if (action === "delete") {
      var delId = String(data.id || "").trim();
      var delLastRow = sheet.getLastRow();
      if (delLastRow <= 1) {
        return ContentService.createTextOutput(JSON.stringify({ status: "success", action: "delete", deleted: 0 })).setMimeType(ContentService.MimeType.JSON);
      }
      var delValues = sheet.getRange(2, 1, delLastRow - 1, map.totalCols).getDisplayValues();
      var delTargetArr = data.record ? buildRowFromRecord_(data.record, map) : null;
      var delFp = delTargetArr ? buildStrictFp_(delTargetArr, map) : "";
      var foundIdx = -1;
      for (var d = 0; d < delValues.length; d++) {
        if (delId && String(delValues[d][map.idApp] || "").trim() === delId) {
          foundIdx = d;
          break;
        }
      }
      if (foundIdx === -1 && delFp) {
        var matches = [];
        for (var d2 = 0; d2 < delValues.length; d2++) {
          if (buildStrictFp_(delValues[d2], map) === delFp) matches.push(d2);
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

    var incomingList = [];
    if (Array.isArray(data.records) && data.records.length > 0) {
      incomingList = data.records.map(function(rec) { return buildRowFromRecord_(rec, map); });
    } else if (Array.isArray(data.rows) && data.rows.length > 0) {
      incomingList = data.rows.map(function(r) {
        var rowCopy = [];
        for (var c = 0; c < map.totalCols; c++) rowCopy.push(r[c] !== undefined && r[c] !== null ? r[c] : "");
        return rowCopy;
      });
    }

    if (incomingList.length === 0) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        action: action,
        added: 0,
        updated: 0,
        skipped: 0,
        sheetName: sheet.getName()
      })).setMimeType(ContentService.MimeType.JSON);
    }

    var curLastRow = sheet.getLastRow();
    var existing = curLastRow > 1
      ? sheet.getRange(2, 1, curLastRow - 1, map.totalCols).getDisplayValues()
      : [];

    var usedRows = {};
    var added = 0;
    var updated = 0;
    var skipped = 0;
    var toAppend = [];

    for (var i = 0; i < incomingList.length; i++) {
      var incoming = incomingList[i];
      var incId = String(incoming[map.idApp] || "").trim();
      var incStrict = buildStrictFp_(incoming, map);
      var incNat = buildNaturalFp_(incoming, map);

      var matchIdx = -1;
      for (var j = 0; j < existing.length; j++) {
        if (usedRows[j]) continue;
        if (incId && String(existing[j][map.idApp] || "").trim() === incId) { matchIdx = j; break; }
      }
      if (matchIdx === -1) {
        for (var j2 = 0; j2 < existing.length; j2++) {
          if (usedRows[j2]) continue;
          if (buildStrictFp_(existing[j2], map) === incStrict) { matchIdx = j2; break; }
        }
      }
      if (matchIdx === -1) {
        var natMatches = [];
        for (var j3 = 0; j3 < existing.length; j3++) {
          if (usedRows[j3]) continue;
          if (buildNaturalFp_(existing[j3], map) === incNat) natMatches.push(j3);
        }
        if (natMatches.length === 1) matchIdx = natMatches[0];
      }

      if (matchIdx !== -1) {
        usedRows[matchIdx] = true;
        var ex = existing[matchIdx];
        var isLink = /^(https?:\\/\\/|www\\.|drive\\.google\\.|docs\\.google\\.)/i.test(String(ex[map.pagoOuNao] || "").trim());
        var normOpt = function(val, defs) {
          var k = normalizeText_(val);
          return (!k || defs.indexOf(k) !== -1) ? "" : k;
        };
        var exVal = parseValCents_(ex[map.valor]);
        var incVal = parseValCents_(incoming[map.valor]);
        var valDiff = (exVal !== incVal) && !(exVal > 0 && incVal === 0);
        var nfDiff = normOpt(ex[map.nf], ["naoemitida", "pendente", "semnf"]) !== normOpt(incoming[map.nf], ["naoemitida", "pendente", "semnf"]);
        var pagDiff = normOpt(ex[map.pagamento], ["pendente", "aguardando", "naopago"]) !== normOpt(incoming[map.pagamento], ["pendente", "aguardando", "naopago"]);
        var colIDiff = !isLink && (normOpt(ex[map.pagoOuNao], ["nao", "naopago", "pendente"]) !== normOpt(incoming[map.pagoOuNao], ["nao", "naopago", "pendente"]));
        var agDiff = map.agente >= 0 && normalizeText_(ex[map.agente]) !== normalizeText_(incoming[map.agente]);
        var contentSame = !valDiff &&
          parseMonthKey_(ex[map.dataVenc]) === parseMonthKey_(incoming[map.dataVenc]) &&
          normalizeText_(ex[map.clube]) === normalizeText_(incoming[map.clube]) &&
          normalizeText_(ex[map.atleta]) === normalizeText_(incoming[map.atleta]) &&
          normalizeText_(ex[map.tipoContrato]) === normalizeText_(incoming[map.tipoContrato]) &&
          parseParcKey_(ex[map.parcelas]) === parseParcKey_(incoming[map.parcelas]) &&
          !nfDiff && !pagDiff && !colIDiff && !agDiff &&
          String(ex[map.obs] || "").trim() === String(incoming[map.obs] || "").trim();

        if (contentSame) {
          if (!String(ex[map.idApp] || "").trim() && incId) {
            sheet.getRange(matchIdx + 2, map.idApp + 1).setValue(incId);
          }
          if (!String(ex[map.dataInsercao] || "").trim() && String(incoming[map.dataInsercao] || "").trim()) {
            sheet.getRange(matchIdx + 2, map.dataInsercao + 1).setValue(incoming[map.dataInsercao]);
          }
          skipped++;
        } else {
          if (exVal > 0 && incVal === 0) incoming[map.valor] = ex[map.valor];
          if (isLink) incoming[map.pagoOuNao] = ex[map.pagoOuNao];
          if (String(ex[map.dataInsercao] || "").trim()) incoming[map.dataInsercao] = ex[map.dataInsercao];
          sheet.getRange(matchIdx + 2, map.parcelas + 1).setNumberFormat("@");
          sheet.getRange(matchIdx + 2, 1, 1, map.totalCols).setValues([incoming]);
          updated++;
        }
      } else {
        toAppend.push(incoming);
      }
    }

    if (toAppend.length > 0) {
      var appendStart = sheet.getLastRow() + 1;
      sheet.getRange(appendStart, map.parcelas + 1, toAppend.length, 1).setNumberFormat("@");
      sheet.getRange(appendStart, 1, toAppend.length, map.totalCols).setValues(toAppend);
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
