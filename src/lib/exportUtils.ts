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
      var lastCol = Math.max(sheet.getLastColumn(), 12);
      var values = lastRow > 0 ? sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues() : [];
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        action: "read",
        version: "2.0",
        sheetName: sheet.getName(),
        rowCount: Math.max(0, lastRow - 1),
        rows: values
      })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      version: "2.0",
      message: "Integração MMB Sports 2-Vias Ativa!",
      sheetName: sheet.getName()
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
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

    var headers = data.headers || ["DATA","VALOR MMB","Clube","Atleta","Tipo de contrato","NF","Parcelas","Pagamento","PAGO OU NÃO","Data do contrato","OBS","ID_APP"];
    var rows = Array.isArray(data.rows) ? data.rows : [];
    var numCols = headers.length;

    // Ensure header row (preserves user's existing column titles, only fills column L = ID_APP if blank)
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, numCols).setValues([headers]);
    } else {
      var headerCellL = sheet.getRange(1, 12).getValue();
      if (!headerCellL) {
        sheet.getRange(1, 12).setValue("ID_APP");
      }
    }

    var normalizeRow = function(r) {
      var rowCopy = [];
      for (var c = 0; c < numCols; c++) {
        rowCopy.push(r[c] !== undefined && r[c] !== null ? r[c] : "");
      }
      return rowCopy;
    };

    if (data.action === "append" && rows.length > 0) {
      var startRow = sheet.getLastRow() + 1;
      var appendRows = rows.map(normalizeRow);
      sheet.getRange(startRow, 1, appendRows.length, numCols).setValues(appendRows);
      SpreadsheetApp.flush();
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        action: "append",
        count: appendRows.length,
        sheetName: sheet.getName()
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // Protect against accidental empty payload wiping existing data
    if (rows.length === 0 && !data.allowEmpty) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "error",
        message: "Lista vazia recebida — planilha mantida intacta por segurança."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    var lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      sheet.getRange(2, 1, lastRow - 1, Math.max(sheet.getLastColumn(), numCols)).clearContent();
    }

    if (rows.length > 0) {
      var normalizedRows = rows.map(normalizeRow);
      sheet.getRange(2, 1, normalizedRows.length, numCols).setValues(normalizedRows);
    }

    SpreadsheetApp.flush();

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      action: "sync",
      count: rows.length,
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
