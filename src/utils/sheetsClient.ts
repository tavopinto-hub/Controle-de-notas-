import { CommissionRecord, StatusNF, StatusPagamento } from '../types';

export const parsePtBrNumber = (val: any): number => {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (val === null || val === undefined) return 0;

  // Strip currency codes/symbols (R$, US$, BRL, USD, EUR, $, €, spaces, leading apostrophe)
  let str = String(val)
    .replace(/^'+/, '')
    .replace(/R\$|US\$|BRL|USD|EUR|[$€£%]/gi, '')
    .replace(/[\s\u00A0]/g, '')
    .trim();

  if (!str) return 0;

  str = str.replace(/[^0-9,.-]/g, '');
  if (!str || str === '-' || str === '.' || str === ',') return 0;

  const hasComma = str.includes(',');
  const hasDot = str.includes('.');

  if (hasComma && hasDot) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      return parseFloat(str.replace(/\./g, '').replace(',', '.')) || 0;
    }
    return parseFloat(str.replace(/,/g, '')) || 0;
  }

  if (hasComma) {
    const parts = str.split(',');
    if (parts.length > 2) {
      return parseFloat(str.replace(/,/g, '')) || 0;
    }
    return parseFloat(str.replace(',', '.')) || 0;
  }

  if (hasDot) {
    // In Brazilian spreadsheets, "4.400", "17.600", or "1.000.000" uses "." as thousands separator
    if (/^-?\d{1,3}(\.\d{3})+$/.test(str)) {
      return parseFloat(str.replace(/\./g, '')) || 0;
    }
    const parts = str.split('.');
    if (parts.length > 2) {
      return parseFloat(str.replace(/\./g, '')) || 0;
    }
    return parseFloat(str) || 0;
  }

  return parseFloat(str) || 0;
};

/**
 * Converts a PT-BR date (DD/MM/YYYY), ISO date (YYYY-MM-DD), or Excel/Sheets serial number (e.g. 46378) to YYYY-MM-DD.
 */
export const parsePtBrDate = (dateVal: any): string => {
  if (dateVal === null || dateVal === undefined || dateVal === '') return '';
  const str = String(dateVal).trim();
  if (!str) return '';

  // Handle Google Sheets / Excel serial date numbers (e.g. 46378 -> 2026-12-22)
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const serial = parseFloat(str);
    if (serial >= 30000 && serial <= 80000) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      if (!isNaN(dt.getTime())) {
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(dt.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    }
  }

  const parts = str.split('/');
  if (parts.length === 3) {
    let [day, month, year] = parts;
    if (year.length === 2) year = '20' + year;
    if (day.length === 1) day = '0' + day;
    if (month.length === 1) month = '0' + month;
    if (year.length === 4 && /^\d{4}$/.test(year) && /^\d{2}$/.test(month) && /^\d{2}$/.test(day)) {
      return `${year}-${month}-${day}`;
    }
  }
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  return '';
};

function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + ch;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

export function cleanTextKey(str?: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function extractGidFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/[?&#]gid=(\d+)/i);
  return match ? match[1] : undefined;
}

/**
 * Converts 0-based column index to A1 notation column letters (0->A, 12->M, 26->AA).
 */
export function colIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

/**
 * RFC-4180 CSV parser supporting quoted commas, escaped quotes (""), and newlines inside quoted cells.
 */
export function parseCsvToMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  // Strip UTF-8 BOM if present
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (next === '\n') i++;
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Dynamic column mapping resolved directly from Row 1 headers of the real Google Sheet.
 * Supports BOTH:
 * - Real 12+ col layout: A:DATA | B:VALOR MMB | C:Clube | D:Atleta | E:Tipo | F:NF | G:Parcelas | H:Pagamento | I:Upload contrato CBF | J:Agente | K:Data do contrato | L:OBS | M:ID_APP | N:DATA_INSERCAO
 * - Legacy 11+ col layout: A:DATA | ... | I:PAGO OU NÃO | J:Data do contrato | K:OBS | L:ID_APP | M:DATA_INSERCAO
 */
export interface SheetColumnMap {
  hasHeader: boolean;
  dataVenc: number;
  valor: number;
  clube: number;
  atleta: number;
  tipoContrato: number;
  nf: number;
  parcelas: number;
  pagamento: number;
  pagoOuNao: number;
  agente: number; // -1 when sheet has no Agente column
  dataContrato: number;
  obs: number;
  idApp: number;
  dataInsercao: number;
  totalCols: number;
}

export function isLikelyHeaderRow(row?: any[]): boolean {
  if (!Array.isArray(row) || row.length === 0) return false;
  const headerStr = row.map((c) => cleanTextKey(String(c || ''))).join(' ');
  return (
    headerStr.includes('valormmb') ||
    headerStr.includes('clube') ||
    headerStr.includes('atleta') ||
    headerStr.includes('tipodecontrato') ||
    headerStr.includes('parcela')
  );
}

export function resolveSheetColumnMap(headerRow?: any[]): SheetColumnMap {
  if (!isLikelyHeaderRow(headerRow)) {
    // Default layout matching the user's real master sheet (A..N with Agente in J)
    return {
      hasHeader: false,
      dataVenc: 0,
      valor: 1,
      clube: 2,
      atleta: 3,
      tipoContrato: 4,
      nf: 5,
      parcelas: 6,
      pagamento: 7,
      pagoOuNao: 8,
      agente: 9,
      dataContrato: 10,
      obs: 11,
      idApp: 12,
      dataInsercao: 13,
      totalCols: 14
    };
  }

  const normalized = (headerRow || []).map((c) => cleanTextKey(String(c || '')));
  const findCol = (predicate: (h: string) => boolean): number => {
    for (let i = 0; i < normalized.length; i++) {
      if (normalized[i] && predicate(normalized[i])) return i;
    }
    return -1;
  };

  const dataVenc = findCol((h) => h === 'data' || h === 'datavencimento' || h === 'vencimento');
  const valor = findCol((h) => h.includes('valormmb') || h === 'valor' || h.includes('comissao'));
  const clube = findCol((h) => h.includes('clube') || h === 'cliente');
  const atleta = findCol((h) => h.includes('atleta') || h === 'jogador');
  const tipoContrato = findCol((h) => h.includes('tipodecontrato') || h === 'tipo' || h.includes('contrato') && h.includes('tipo'));
  const nf = findCol((h) => h === 'nf' || h.includes('notafiscal') || h === 'statusnf');
  const parcelas = findCol((h) => h.includes('parcela'));
  const pagamento = findCol((h) => h === 'pagamento' || h === 'datapagamento');
  const pagoOuNao = findCol((h) => h.includes('pagoounao') || h.includes('uploadcontratocbf') || h.includes('contratocbf') || h === 'pago');
  const agente = findCol((h) => h.includes('agente') || h.includes('captador'));
  const dataContrato = findCol((h) => h.includes('datadocontrato') || h.includes('datacontrato'));
  const obs = findCol((h) => h === 'obs' || h.startsWith('observac'));
  let idApp = findCol((h) => h === 'idapp' || h === 'appid');
  let dataInsercao = findCol((h) => h.includes('datainsercao') || h.includes('inseridoem') || h === 'datadeinsercao');

  // Find the last non-empty header index so ID_APP / DATA_INSERCAO NEVER collide with real columns like Agente or OBS
  let lastUsedHeaderIdx = 10;
  for (let i = 0; i < normalized.length; i++) {
    if (normalized[i]) {
      lastUsedHeaderIdx = Math.max(lastUsedHeaderIdx, i);
    }
  }
  const knownCols = [dataVenc, valor, clube, atleta, tipoContrato, nf, parcelas, pagamento, pagoOuNao, agente, dataContrato, obs];
  for (const idx of knownCols) {
    if (idx >= 0) lastUsedHeaderIdx = Math.max(lastUsedHeaderIdx, idx);
  }

  if (idApp === -1) {
    idApp = lastUsedHeaderIdx + 1;
    lastUsedHeaderIdx = idApp;
  }
  if (dataInsercao === -1) {
    dataInsercao = Math.max(lastUsedHeaderIdx, idApp) + 1;
  }

  const totalCols = Math.max(
    13,
    ...([dataVenc, valor, clube, atleta, tipoContrato, nf, parcelas, pagamento, pagoOuNao, agente, dataContrato, obs, idApp, dataInsercao].map((i) => i + 1))
  );

  return {
    hasHeader: true,
    dataVenc: dataVenc >= 0 ? dataVenc : 0,
    valor: valor >= 0 ? valor : 1,
    clube: clube >= 0 ? clube : 2,
    atleta: atleta >= 0 ? atleta : 3,
    tipoContrato: tipoContrato >= 0 ? tipoContrato : 4,
    nf: nf >= 0 ? nf : 5,
    parcelas: parcelas >= 0 ? parcelas : 6,
    pagamento: pagamento >= 0 ? pagamento : 7,
    pagoOuNao: pagoOuNao >= 0 ? pagoOuNao : 8,
    agente,
    dataContrato: dataContrato >= 0 ? dataContrato : (agente >= 0 ? 10 : 9),
    obs: obs >= 0 ? obs : (agente >= 0 ? 11 : 10),
    idApp,
    dataInsercao,
    totalCols
  };
}

/**
 * Extracts local/ISO YYYY-MM-DD insertion date from a record's criadoEm field.
 * Returns '' for legacy rows imported without an insertion date so they are never mistaken for new rows.
 */
export function getInsertionDateIso(rec: Pick<CommissionRecord, 'criadoEm'>): string {
  const raw = (rec.criadoEm || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  if (raw.includes('/')) return parsePtBrDate(raw);
  return '';
}

/**
 * Returns ONLY records inserted on or after the specified YYYY-MM-DD date.
 */
export function filterRecordsInsertedSince(records: CommissionRecord[], sinceIsoDate: string): CommissionRecord[] {
  const target = (sinceIsoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) return [];
  return records.filter((rec) => {
    const inserted = getInsertionDateIso(rec);
    return Boolean(inserted && inserted >= target);
  });
}

const isDateLikeValue = (v: string): boolean => /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test((v || '').trim()) || /^\d{4}-\d{2}-\d{2}/.test((v || '').trim());

const isSyntheticAppId = (v: string): boolean => /^(sheet-[a-z0-9]+-\d+|rec-\d+.*)$/i.test((v || '').trim());

const parseAgentesCell = (raw: string): string[] => {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === '-' || isDateLikeValue(trimmed) || isSyntheticAppId(trimmed)) return [];
  return trimmed
    .split(/[,;/|]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '-' && !isDateLikeValue(s));
};

/**
 * Parses a 2D array of Google Sheet rows into CommissionRecord objects using dynamic Row 1 header detection.
 */
export function parseSheetMatrixToRecords(rows: any[][]): CommissionRecord[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const colMap = resolveSheetColumnMap(rows[0]);
  const startIndex = colMap.hasHeader ? 1 : 0;
  const records: CommissionRecord[] = [];
  const occurrenceCounter = new Map<string, number>();

  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i] || [];
    const rawData = row[colMap.dataVenc];
    const dataVenc = parsePtBrDate(rawData);
    const valor = parsePtBrNumber(row[colMap.valor]);
    const clube = String(row[colMap.clube] ?? '').trim();
    const atleta = String(row[colMap.atleta] ?? '').trim();
    const tipoContrato = String(row[colMap.tipoContrato] ?? '').trim();
    const nfInfo = String(row[colMap.nf] ?? '').trim();
    const parcelas = String(row[colMap.parcelas] ?? '').trim();
    const pagamentoInfo = String(row[colMap.pagamento] ?? '').trim();
    const pagoOuNaoVal = String(row[colMap.pagoOuNao] ?? '').trim();
    const agenteRaw = colMap.agente >= 0 ? String(row[colMap.agente] ?? '').trim() : '';
    const dataContrato = parsePtBrDate(row[colMap.dataContrato]);
    const obsRaw = String(row[colMap.obs] ?? '').trim();
    const rowIdRaw = colMap.idApp >= 0 ? String(row[colMap.idApp] ?? '').trim() : '';
    const dataInsercao = colMap.dataInsercao >= 0 ? parsePtBrDate(row[colMap.dataInsercao]) : '';

    if (!clube && !atleta && !valor && !dataVenc) continue;

    // Clean legacy artifact: if an old script accidentally wrote ID_APP inside OBS (col L), keep it as resolved ID fallback
    const obsLooksLikeId = isSyntheticAppId(obsRaw);
    const rowId = rowIdRaw || (obsLooksLikeId ? obsRaw : '');
    const obs = obsLooksLikeId ? '' : obsRaw;
    const agentesList = parseAgentesCell(agenteRaw);

    let parcelaAtual = 1;
    let totalParcelas = 1;
    if (parcelas) {
      const matchParc = parcelas.match(/(\d+)\s*(?:de|\/)\s*(\d+)/i);
      if (matchParc) {
        parcelaAtual = parseInt(matchParc[1], 10);
        totalParcelas = parseInt(matchParc[2], 10);
      }
    }

    const nfInfoLower = nfInfo.toLowerCase();
    const pagoOuNaoLower = pagoOuNaoVal.toLowerCase();
    const pagamentoLower = pagamentoInfo.toLowerCase();

    const isPaid =
      pagoOuNaoLower.includes('sim') ||
      pagoOuNaoLower === 'pago' ||
      pagoOuNaoLower.includes('(pago)') ||
      nfInfoLower.includes('pg') ||
      pagamentoLower.includes('pg') ||
      pagamentoLower === 'pago';

    const isCancelled = nfInfoLower.includes('cancelada');
    const isNotAuthorized = nfInfoLower.includes('não autorizada') || nfInfoLower.includes('nao autorizada');
    const isNotIssued =
      nfInfoLower === 'não emitida' ||
      nfInfoLower === 'nao emitida' ||
      nfInfoLower === '-' ||
      nfInfoLower === '';

    const isNfIssued =
      !isNotIssued &&
      !isCancelled &&
      !isNotAuthorized &&
      (nfInfoLower.includes('nf') || nfInfoLower.includes('emitida') || nfInfoLower.includes('enviada') || /\d{2,}/.test(nfInfo));

    let statusNF: StatusNF = 'Não emitida';
    if (isCancelled) statusNF = 'Cancelada';
    else if (isNotAuthorized) statusNF = 'Não autorizada';
    else if (isNfIssued) statusNF = 'Emitida';
    else if (nfInfoLower.includes('pendente')) statusNF = 'Pendente';

    const statusPagamento: StatusPagamento = isPaid ? 'Pago' : 'Aguardando';
    const clienteDisplay = clube || atleta || 'Márcio Bittencourt Sports';

    // Occurrence-based deterministic ID (stable even if rows above are inserted or deleted)
    const naturalFp = `${dataVenc}_${cleanTextKey(clube)}_${cleanTextKey(atleta)}_${parcelaAtual}/${totalParcelas}_${cleanTextKey(tipoContrato)}_${cleanTextKey(agenteRaw)}_${cleanTextKey(obs.slice(0, 24))}`;
    const occ = occurrenceCounter.get(naturalFp) || 0;
    occurrenceCounter.set(naturalFp, occ + 1);

    const resolvedId = rowId || `sheet-${simpleHash(naturalFp)}-${occ}`;

    records.push({
      id: resolvedId,
      numeroContrato: `CT-MBS-${String(records.length + 1).padStart(3, '0')}`,
      clienteNome: clienteDisplay,
      clube: clube || '-',
      atleta: atleta || '-',
      tipoContrato: tipoContrato || 'Intermediação',
      clienteCnpjCpf: '',
      servicoDescricao: tipoContrato ? `${tipoContrato}${atleta && atleta !== '-' ? ` - Atleta: ${atleta}` : ''}` : 'Intermediação Esportiva',
      valorBaseContrato: valor,
      percentualComissao: 100,
      valorComissao: valor,
      dataVencimentoNF: dataVenc || new Date().toISOString().split('T')[0],
      dataContrato: dataContrato || '',
      statusNF,
      numeroNF: nfInfo || 'Não emitida',
      dataEmissaoNF: isNfIssued ? (dataContrato || dataVenc) : '',
      statusPagamento,
      pagoOuNao: isPaid ? 'SIM (PAGO)' : (pagoOuNaoVal || 'NÃO'),
      dataPagamento: isPaid ? (parsePtBrDate(pagamentoInfo) || dataVenc) : '',
      observacoes: obs || '',
      criadoEm: dataInsercao || '',
      agentes: agentesList.length > 0 ? agentesList : undefined,
      captadores: agentesList.length > 0 ? agentesList : undefined,
      parcelaAtual,
      totalParcelas
    });
  }

  return records;
}

/**
 * Fetches ALL rows via Google Sheets CSV export (with cache busting & CORS support).
 * Unlike gviz/tq (which can silently truncate rows on mixed column types or filters),
 * export?format=csv always returns every row in the tab.
 */
export async function fetchSheetMatrixViaCsvExport(
  spreadsheetId: string,
  gid?: string
): Promise<{ ok: boolean; rows?: any[][]; error?: string }> {
  try {
    const params = new URLSearchParams({ format: 'csv', _t: String(Date.now()) });
    if (gid) params.set('gid', gid);
    const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/export?${params.toString()}`;
    const res = await fetch(csvUrl, { cache: 'no-store', redirect: 'follow' });
    if (!res.ok) {
      return { ok: false, error: `CSV export retornou HTTP ${res.status}.` };
    }
    const text = await res.text();
    if (!text || text.trim().startsWith('<!DOCTYPE') || text.trim().startsWith('<html')) {
      return { ok: false, error: 'Planilha não está pública para leitura CSV direta.' };
    }
    const rows = parseCsvToMatrix(text);
    return { ok: true, rows };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao baixar CSV da planilha.' };
  }
}

export async function fetchSheetRecordsDirectly(spreadsheetId: string, gid?: string): Promise<CommissionRecord[]> {
  // 1. Prefer CSV export (returns 100% of rows cleanly)
  const csvRes = await fetchSheetMatrixViaCsvExport(spreadsheetId, gid);
  if (csvRes.ok && Array.isArray(csvRes.rows) && csvRes.rows.length > 0) {
    return parseSheetMatrixToRecords(csvRes.rows);
  }

  // 2. Fallback to GViz JSON
  const gvizUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:json${gid ? `&gid=${encodeURIComponent(gid)}` : ''}`;
  const res = await fetch(gvizUrl, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Status HTTP ${res.status}`);
  const text = await res.text();
  if (!text.includes('google.visualization.Query.setResponse')) {
    throw new Error('Planilha não está pública para leitura direta sem autorização.');
  }
  const jsonStr = text
    .replace('/*O_o*/', '')
    .replace('google.visualization.Query.setResponse(', '')
    .slice(0, -2);
  const json = JSON.parse(jsonStr);

  const headerRow = (json.table?.cols || []).map((c: any) => c?.label || '');
  const dataRows = (json.table?.rows || []).map((r: any) => {
    const colCount = Math.max(headerRow.length, 14);
    const rowArr: any[] = [];
    for (let col = 0; col < colCount; col++) {
      if (!r.c || !r.c[col]) {
        rowArr.push('');
      } else {
        rowArr.push(r.c[col].f !== undefined && r.c[col].f !== null ? r.c[col].f : (r.c[col].v ?? ''));
      }
    }
    return rowArr;
  });

  const matrix: any[][] = isLikelyHeaderRow(headerRow) ? [headerRow, ...dataRows] : dataRows;
  return parseSheetMatrixToRecords(matrix);
}

/**
 * SHEET-FIRST RECONCILIATION (Google Sheets is the single source of truth):
 * - Confirmed rows come 100% from the live Google Sheet (deletions, edits, and additions in the sheet reflect immediately!).
 * - Any record sitting in the durable local `outboxRecords` (created or edited locally in the app and NOT yet confirmed written to the sheet)
 *   is ALWAYS preserved and overlaid on top so ZERO new/edited records are ever lost!
 * - If an outbox record is already present on the live sheet with identical content, it is auto-confirmed and removed from the outbox.
 */
export function reconcileSheetRecordsWithOutbox(
  sheetRecords: CommissionRecord[],
  outboxRecords: CommissionRecord[],
  pendingDeleteIds: string[]
): {
  records: CommissionRecord[];
  confirmedOutboxIds: string[];
  preservedOutboxCount: number;
} {
  const deletedSet = new Set(pendingDeleteIds);
  const baseSheet = sheetRecords.filter((r) => !deletedSet.has(r.id)).map((r) => ({ ...r }));

  if (!outboxRecords.length) {
    return {
      records: baseSheet,
      confirmedOutboxIds: [],
      preservedOutboxCount: 0
    };
  }

  const confirmedOutboxIds: string[] = [];
  const toPrepend: CommissionRecord[] = [];
  const matchedSheetIndices = new Set<number>();

  for (const outRec of outboxRecords) {
    if (deletedSet.has(outRec.id)) {
      confirmedOutboxIds.push(outRec.id);
      continue;
    }

    const outMeta = extractRecordMeta(outRec);
    // Find matching row on live sheet (by ID, then strict fingerprint)
    let matchIdx = baseSheet.findIndex((sr, idx) => !matchedSheetIndices.has(idx) && sr.id === outRec.id);
    if (matchIdx === -1) {
      matchIdx = baseSheet.findIndex((sr, idx) => {
        if (matchedSheetIndices.has(idx)) return false;
        const sm = extractRecordMeta(sr);
        return sm.strict === outMeta.strict;
      });
    }

    if (matchIdx !== -1) {
      matchedSheetIndices.add(matchIdx);
      const sheetMeta = extractRecordMeta(baseSheet[matchIdx]);
      if (!hasRowContentDiff(sheetMeta as any, outMeta)) {
        // Sheet already reflects this exact record! Safe to clear from outbox.
        confirmedOutboxIds.push(outRec.id);
      } else {
        // Local edit hasn't landed on the sheet yet — preserve local version on top!
        baseSheet[matchIdx] = { ...outRec };
      }
    } else {
      // Brand-new local record NOT on the sheet yet — ALWAYS keep at the top so it's never lost!
      toPrepend.push({ ...outRec });
    }
  }

  return {
    records: [...toPrepend, ...baseSheet],
    confirmedOutboxIds,
    preservedOutboxCount: outboxRecords.length - confirmedOutboxIds.length
  };
}

// Keep legacy helper export for any remaining imports
export function mergeSheetRecordsWithAppRecords(
  appRecords: CommissionRecord[],
  sheetRecords: CommissionRecord[]
): { merged: CommissionRecord[]; addedCount: number; updatedCount: number; removedIds: string[]; hasChanges: boolean } {
  const { records } = reconcileSheetRecordsWithOutbox(sheetRecords, [], []);
  return {
    merged: records,
    addedCount: Math.max(0, records.length - appRecords.length),
    updatedCount: 0,
    removedIds: [],
    hasChanges: JSON.stringify(appRecords) !== JSON.stringify(records)
  };
}

// ---------- Direct Browser 2-Way Google Sheets Sync ----------

export const SHEETS_HEADERS_WITH_ID = [
  'DATA',
  'VALOR MMB',
  'Clube',
  'Atleta',
  'Tipo de contrato',
  'NF',
  'Parcelas',
  'Pagamento',
  'Upload contrato CBF',
  'Agente',
  'Data do contrato',
  'OBS',
  'ID_APP',
  'DATA_INSERCAO'
];

const formatIsoToBr = (d?: string): string => {
  if (!d) return '';
  if (d.includes('/')) return d;
  const parts = d.slice(0, 10).split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return d;
};

const buildNfDisplay = (rec: CommissionRecord): string => {
  if (rec.numeroNF && rec.numeroNF !== '-' && rec.numeroNF !== 'Não emitida') {
    return rec.numeroNF;
  }
  if (rec.statusNF === 'Emitida') return 'NF Emitida';
  if (rec.statusNF === 'Cancelada') return 'Cancelada';
  if (rec.statusNF === 'Não autorizada') return 'Não autorizada';
  return 'Não emitida';
};

const getAgentesString = (rec: CommissionRecord): string => {
  const list = (rec.agentes && rec.agentes.length > 0) ? rec.agentes : (rec.captadores || []);
  return list.filter(Boolean).join(', ');
};

/**
 * Formats a CommissionRecord dynamically according to the live Google Sheet's column map.
 * Never writes ID_APP into OBS or DATA_INSERCAO into Agente!
 */
export function formatRecordForSheetsByMap(
  rec: CommissionRecord,
  colMap: SheetColumnMap,
  forceLiteralPrefix: boolean = false
): (string | number)[] {
  const row: (string | number)[] = new Array(colMap.totalCols).fill('');
  const clube = (rec.clube || rec.clienteNome || '-').trim();
  const atleta = (rec.atleta || '-').trim();
  const parcText = `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`;
  const valorNum = Math.round((Number(rec.valorComissao) || 0) * 100) / 100;
  const insertedIso = getInsertionDateIso(rec);

  row[colMap.dataVenc] = formatIsoToBr(rec.dataVencimentoNF);
  row[colMap.valor] = valorNum;
  row[colMap.clube] = clube;
  row[colMap.atleta] = atleta;
  row[colMap.tipoContrato] = rec.tipoContrato || rec.servicoDescricao || 'Intermediação';
  row[colMap.nf] = buildNfDisplay(rec);
  row[colMap.parcelas] = forceLiteralPrefix ? `'${parcText}` : parcText;
  row[colMap.pagamento] = rec.dataPagamento ? formatIsoToBr(rec.dataPagamento) : (rec.statusPagamento === 'Pago' ? 'Pago' : 'Pendente');
  row[colMap.pagoOuNao] = rec.pagoOuNao || (rec.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO');
  if (colMap.agente >= 0) {
    row[colMap.agente] = getAgentesString(rec);
  }
  row[colMap.dataContrato] = formatIsoToBr(rec.dataContrato || insertedIso);
  row[colMap.obs] = (rec.observacoes || '').replace(/[\r\n\t]/g, ' ');
  if (colMap.idApp >= 0) {
    row[colMap.idApp] = rec.id;
  }
  if (colMap.dataInsercao >= 0) {
    row[colMap.dataInsercao] = insertedIso ? formatIsoToBr(insertedIso) : '';
  }

  return row;
}

export function formatRecordForSheetsApi(rec: CommissionRecord, forceLiteralPrefix: boolean = false): (string | number)[] {
  return formatRecordForSheetsByMap(rec, resolveSheetColumnMap(undefined), forceLiteralPrefix);
}

const escapeSheetRangeName = (sheetName: string): string => {
  const escaped = sheetName.replace(/'/g, "''");
  return `'${escaped}'`;
};

export interface UpsertSyncResult {
  ok: boolean;
  sheetName?: string;
  addedCount?: number;
  updatedCount?: number;
  skippedCount?: number;
  deletedCount?: number;
  updatedRows?: number;
  authRequired?: boolean;
  error?: string;
}

const buildRowFingerprints = (row: {
  dataVencimento: string;
  valorCents: number;
  clube: string;
  atleta: string;
  parcela: string;
  tipo: string;
  agente: string;
}) => {
  const month = (row.dataVencimento || '').slice(0, 7);
  const fullDate = (row.dataVencimento || '').slice(0, 10);
  const club = cleanTextKey(row.clube);
  const ath = cleanTextKey(row.atleta);
  const tipo = cleanTextKey(row.tipo);
  const ag = cleanTextKey(row.agente);
  return {
    strict: `${month}|${row.valorCents}|${club}|${ath}|${row.parcela}|${tipo}|${ag}`,
    loose: `${fullDate}|${row.valorCents}|${club}|${ath}|${row.parcela}`,
    natural: `${month}|${club}|${ath}|${row.parcela}|${ag}`
  };
};

const extractRowMeta = (rawRow: any[], rowIndex1Based: number, colMap: SheetColumnMap) => {
  const dataVenc = parsePtBrDate(rawRow[colMap.dataVenc]);
  const valor = parsePtBrNumber(rawRow[colMap.valor]);
  const valorCents = Math.round(valor * 100);
  const clube = String(rawRow[colMap.clube] ?? '').trim();
  const atleta = String(rawRow[colMap.atleta] ?? '').trim();
  const tipo = String(rawRow[colMap.tipoContrato] ?? '').trim();
  const nf = String(rawRow[colMap.nf] ?? '').trim();
  const parcRaw = String(rawRow[colMap.parcelas] ?? '').trim();
  let parcelaAtual = 1;
  let totalParcelas = 1;
  const m = parcRaw.match(/(\d+)\s*(?:de|\/)\s*(\d+)/i);
  if (m) {
    parcelaAtual = parseInt(m[1], 10);
    totalParcelas = parseInt(m[2], 10);
  }
  const parcela = `${parcelaAtual}/${totalParcelas}`;
  const pagamento = String(rawRow[colMap.pagamento] ?? '').trim();
  const pagoOuNao = String(rawRow[colMap.pagoOuNao] ?? '').trim();
  const agenteRaw = colMap.agente >= 0 ? String(rawRow[colMap.agente] ?? '').trim() : '';
  const agente = parseAgentesCell(agenteRaw).join(', ');
  const dataContrato = parsePtBrDate(rawRow[colMap.dataContrato]);
  const obsRaw = String(rawRow[colMap.obs] ?? '').trim();
  const obsLooksLikeId = isSyntheticAppId(obsRaw);
  const obs = obsLooksLikeId ? '' : obsRaw;
  const idRaw = colMap.idApp >= 0 ? String(rawRow[colMap.idApp] ?? '').trim() : '';
  const id = idRaw || (obsLooksLikeId ? obsRaw : '');
  const dataInsercao = colMap.dataInsercao >= 0 ? parsePtBrDate(rawRow[colMap.dataInsercao]) : '';

  const fps = buildRowFingerprints({ dataVencimento: dataVenc, valorCents, clube, atleta, parcela, tipo, agente });

  return {
    rowIndex: rowIndex1Based,
    dataVenc,
    valorCents,
    clube,
    atleta,
    tipo,
    nf,
    parcela,
    pagamento,
    pagoOuNao,
    agente,
    dataContrato,
    obs,
    id,
    dataInsercao,
    ...fps
  };
};

const extractRecordMeta = (rec: CommissionRecord) => {
  const dataVenc = (rec.dataVencimentoNF || '').slice(0, 10);
  const valorCents = Math.round((Number(rec.valorComissao) || 0) * 100);
  const clube = (rec.clube || rec.clienteNome || '-').trim();
  const atleta = (rec.atleta || '-').trim();
  const tipo = (rec.tipoContrato || rec.servicoDescricao || 'Intermediação').trim();
  const nf = buildNfDisplay(rec).trim();
  const parcela = `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`;
  const pagamento = rec.dataPagamento
    ? formatIsoToBr(rec.dataPagamento)
    : (rec.statusPagamento === 'Pago' ? 'Pago' : 'Pendente');
  const pagoOuNao = (rec.pagoOuNao || (rec.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO')).trim();
  const agente = getAgentesString(rec);
  const dataInsercao = getInsertionDateIso(rec);
  const dataContrato = (rec.dataContrato || dataInsercao || '').slice(0, 10);
  const obs = (rec.observacoes || '').replace(/[\r\n\t]/g, ' ').trim();
  const id = rec.id;

  const fps = buildRowFingerprints({ dataVencimento: dataVenc, valorCents, clube, atleta, parcela, tipo, agente });

  return {
    dataVenc,
    valorCents,
    clube,
    atleta,
    tipo,
    nf,
    parcela,
    pagamento,
    pagoOuNao,
    agente,
    dataContrato,
    obs,
    id,
    dataInsercao,
    ...fps
  };
};

const isLinkValue = (v: string): boolean => /^(https?:\/\/|www\.|drive\.google\.|docs\.google\.)/i.test((v || '').trim());

const normalizeStatusDefault = (raw: string, defaults: string[]): string => {
  const key = cleanTextKey(raw);
  if (!key || defaults.includes(key)) return '';
  return key;
};

const hasRowContentDiff = (
  sheetRow: {
    dataVenc: string;
    valorCents: number;
    clube: string;
    atleta: string;
    tipo: string;
    nf: string;
    parcela: string;
    pagamento: string;
    pagoOuNao: string;
    agente?: string;
    dataContrato: string;
    obs: string;
  },
  recMeta: ReturnType<typeof extractRecordMeta>
): boolean => {
  if (sheetRow.valorCents !== recMeta.valorCents) {
    if (!(sheetRow.valorCents > 0 && recMeta.valorCents === 0)) return true;
  }
  if (sheetRow.dataVenc !== recMeta.dataVenc) return true;
  if (cleanTextKey(sheetRow.clube) !== cleanTextKey(recMeta.clube)) return true;
  if (cleanTextKey(sheetRow.atleta) !== cleanTextKey(recMeta.atleta)) return true;
  if (cleanTextKey(sheetRow.tipo) !== cleanTextKey(recMeta.tipo)) return true;
  if (
    normalizeStatusDefault(sheetRow.nf, ['naoemitida', 'pendente', 'semnf']) !==
    normalizeStatusDefault(recMeta.nf, ['naoemitida', 'pendente', 'semnf'])
  ) {
    return true;
  }
  if (sheetRow.parcela !== recMeta.parcela) return true;
  if (
    normalizeStatusDefault(sheetRow.pagamento, ['pendente', 'aguardando', 'naopago']) !==
    normalizeStatusDefault(recMeta.pagamento, ['pendente', 'aguardando', 'naopago'])
  ) {
    return true;
  }
  if (!isLinkValue(sheetRow.pagoOuNao)) {
    if (
      normalizeStatusDefault(sheetRow.pagoOuNao, ['nao', 'naopago', 'pendente']) !==
      normalizeStatusDefault(recMeta.pagoOuNao, ['nao', 'naopago', 'pendente'])
    ) {
      return true;
    }
  }
  if (cleanTextKey(sheetRow.agente || '') !== cleanTextKey(recMeta.agente || '')) return true;
  if (recMeta.dataContrato && sheetRow.dataContrato !== recMeta.dataContrato) return true;
  if (sheetRow.obs !== recMeta.obs) return true;
  return false;
};

async function getSheetMetaViaOAuth(
  spreadsheetId: string,
  preferredName: string | undefined,
  accessToken: string
): Promise<{ title: string; sheetId?: number; authRequired?: boolean; error?: string }> {
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (metaRes.status === 401) {
    return {
      title: preferredName || 'Página1',
      authRequired: true,
      error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.'
    };
  }
  if (metaRes.status === 403) {
    return {
      title: preferredName || 'Página1',
      error: 'Sua conta Google não tem permissão para acessar esta planilha. Verifique o compartilhamento.'
    };
  }
  if (!metaRes.ok) {
    const errText = await metaRes.text().catch(() => '');
    return {
      title: preferredName || 'Página1',
      error: `Erro ao abrir metadados da planilha (HTTP ${metaRes.status})${errText ? `: ${errText.slice(0, 120)}` : ''}`
    };
  }
  const metaJson = await metaRes.json();
  const sheets: Array<{ title: string; sheetId: number }> = (metaJson?.sheets || [])
    .map((s: any) => ({ title: s?.properties?.title, sheetId: s?.properties?.sheetId }))
    .filter((s: any) => typeof s.title === 'string' && s.title.length > 0);
  if (!sheets.length) return { title: preferredName || 'Página1' };
  if (preferredName) {
    const exact = sheets.find((s) => s.title === preferredName);
    if (exact) return exact;
    const ci = sheets.find((s) => s.title.toLowerCase() === preferredName.toLowerCase());
    if (ci) return ci;
  }
  return sheets[0];
}

export async function fetchSheetMatrixViaOAuth(
  spreadsheetId: string,
  sheetName: string | undefined,
  accessToken: string
): Promise<{ ok: boolean; rows?: any[][]; sheetName?: string; authRequired?: boolean; error?: string }> {
  try {
    const resolved = await getSheetMetaViaOAuth(spreadsheetId, sheetName, accessToken);
    if (resolved.error) {
      return { ok: false, authRequired: resolved.authRequired, error: resolved.error };
    }
    const range = `${escapeSheetRangeName(resolved.title)}!A:Z`;
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' }
    );
    if (res.status === 401) {
      return { ok: false, authRequired: true, error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.' };
    }
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { ok: false, error: errJson?.error?.message || `Erro ao ler a planilha (HTTP ${res.status}).` };
    }
    const data = await res.json();
    const rows: any[][] = Array.isArray(data?.values) ? data.values : [];
    return { ok: true, rows, sheetName: resolved.title };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro de rede ao ler planilha via Google API.' };
  }
}

/**
 * TRUE INCREMENTAL 2-WAY UPSERT (OAuth API v4) with dynamic column detection:
 * - Reads live rows (A:Z) and maps columns from Row 1 headers (respecting Agente, OBS, etc.)
 * - NEVER clears or overwrites the whole spreadsheet!
 * - Appends ONLY truly new rows, updates ONLY modified rows, skips unchanged rows.
 */
export async function upsertRecordsToSheetsViaOAuth(
  spreadsheetId: string,
  sheetName: string | undefined,
  recordsToUpsert: CommissionRecord[],
  accessToken: string,
  options?: { allowOverwriteExisting?: boolean }
): Promise<UpsertSyncResult> {
  try {
    if (!recordsToUpsert.length) {
      return { ok: true, addedCount: 0, updatedCount: 0, skippedCount: 0, updatedRows: 0 };
    }

    const allowOverwriteExisting = options?.allowOverwriteExisting ?? true;
    const resolved = await getSheetMetaViaOAuth(spreadsheetId, sheetName, accessToken);
    if (resolved.error) {
      return { ok: false, authRequired: resolved.authRequired, error: resolved.error };
    }

    const tabPrefix = escapeSheetRangeName(resolved.title);

    // 1. Read current live sheet (A:Z)
    const readRange = `${tabPrefix}!A:Z`;
    const readRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(readRange)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' }
    );
    if (readRes.status === 401) {
      return { ok: false, authRequired: true, error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.' };
    }
    if (!readRes.ok) {
      const errJson = await readRes.json().catch(() => null);
      return { ok: false, error: errJson?.error?.message || `Erro ao ler planilha atual antes de gravar (HTTP ${readRes.status}).` };
    }

    const readData = await readRes.json();
    const rawMatrix: any[][] = Array.isArray(readData?.values) ? readData.values : [];
    const colMap = resolveSheetColumnMap(rawMatrix[0]);
    const lastColLetter = colIndexToLetter(colMap.totalCols - 1);
    const idColLetter = colIndexToLetter(colMap.idApp);
    const insColLetter = colIndexToLetter(colMap.dataInsercao);

    // 2. Preserve existing header titles; only fill blank ID_APP / DATA_INSERCAO cells at the end
    let startDataRowIdx = 0;
    if (rawMatrix.length === 0) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabPrefix}!A1:${colIndexToLetter(SHEETS_HEADERS_WITH_ID.length - 1)}1`)}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: [SHEETS_HEADERS_WITH_ID] })
        }
      );
      startDataRowIdx = 1;
    } else if (colMap.hasHeader) {
      startDataRowIdx = 1;
      const headerRow = rawMatrix[0] || [];
      const headerPatches: Array<{ range: string; values: string[][] }> = [];
      if (!String(headerRow[colMap.idApp] || '').trim()) {
        headerPatches.push({ range: `${tabPrefix}!${idColLetter}1`, values: [['ID_APP']] });
      }
      if (!String(headerRow[colMap.dataInsercao] || '').trim()) {
        headerPatches.push({ range: `${tabPrefix}!${insColLetter}1`, values: [['DATA_INSERCAO']] });
      }
      if (headerPatches.length > 0) {
        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: headerPatches })
          }
        );
      }
    }

    // 3. Index all live sheet rows using dynamic column map
    const liveRows: ReturnType<typeof extractRowMeta>[] = [];
    const sheetNaturalCount = new Map<string, number>();
    for (let i = startDataRowIdx; i < rawMatrix.length; i++) {
      const row = rawMatrix[i] || [];
      const meta = extractRowMeta(row, i + 1, colMap);
      if (!meta.clube && !meta.atleta && meta.valorCents === 0 && !meta.dataVenc) continue;
      liveRows.push(meta);
      sheetNaturalCount.set(meta.natural, (sheetNaturalCount.get(meta.natural) || 0) + 1);
    }

    const incomingNaturalCount = new Map<string, number>();
    const incomingMetas = recordsToUpsert.map((rec) => {
      const m = extractRecordMeta(rec);
      incomingNaturalCount.set(m.natural, (incomingNaturalCount.get(m.natural) || 0) + 1);
      return { rec, meta: m };
    });

    const usedSheetRowNums = new Set<number>();
    const updateData: Array<{ range: string; values: (string | number)[][] }> = [];
    const appendRows: (string | number)[][] = [];
    const idBackfillData: Array<{ range: string; values: string[][] }> = [];
    let skippedCount = 0;

    const findMatch = (meta: ReturnType<typeof extractRecordMeta>) => {
      // 1. Exact ID_APP match (only when non-empty and row matches same installment/month)
      const byId = liveRows.find(
        (sr) =>
          sr.id &&
          sr.id === meta.id &&
          !usedSheetRowNums.has(sr.rowIndex) &&
          (!sr.parcela || sr.parcela === meta.parcela)
      );
      if (byId) return byId;
      // 2. Strict fingerprint (month + value + clube + atleta + parcela + tipo + agente)
      const byStrict = liveRows.find((sr) => sr.strict === meta.strict && !usedSheetRowNums.has(sr.rowIndex));
      if (byStrict) return byStrict;
      // 3. Loose fingerprint (exact full date + value + clube + atleta + parcela)
      const byLoose = liveRows.find((sr) => sr.loose === meta.loose && !usedSheetRowNums.has(sr.rowIndex));
      if (byLoose) return byLoose;
      // Never match on value-free natural key — prevents overwriting 1/6 with 6/6 or different values!
      return undefined;
    };

    for (const { rec, meta } of incomingMetas) {
      const match = findMatch(meta);
      if (match) {
        usedSheetRowNums.add(match.rowIndex);
        if (!allowOverwriteExisting) {
          skippedCount++;
          continue;
        }
        if (hasRowContentDiff(match, meta)) {
          const rowValues = formatRecordForSheetsByMap(rec, colMap, true);
          if (match.valorCents > 0 && meta.valorCents === 0) {
            rowValues[colMap.valor] = match.valorCents / 100;
          }
          if (isLinkValue(match.pagoOuNao)) {
            rowValues[colMap.pagoOuNao] = match.pagoOuNao;
          }
          if (match.dataInsercao) {
            rowValues[colMap.dataInsercao] = formatIsoToBr(match.dataInsercao);
          }
          updateData.push({
            range: `${tabPrefix}!A${match.rowIndex}:${lastColLetter}${match.rowIndex}`,
            values: [rowValues]
          });
        } else {
          if (!match.id) {
            idBackfillData.push({
              range: `${tabPrefix}!${idColLetter}${match.rowIndex}`,
              values: [[rec.id]]
            });
          }
          if (!match.dataInsercao && meta.dataInsercao) {
            idBackfillData.push({
              range: `${tabPrefix}!${insColLetter}${match.rowIndex}`,
              values: [[formatIsoToBr(meta.dataInsercao)]]
            });
          }
          skippedCount++;
        }
      } else {
        appendRows.push(formatRecordForSheetsByMap(rec, colMap, true));
      }
    }

    const allBatchUpdates = [...updateData, ...idBackfillData];
    if (allBatchUpdates.length > 0) {
      const chunkSize = 100;
      for (let i = 0; i < allBatchUpdates.length; i += chunkSize) {
        const chunk = allBatchUpdates.slice(i, i + chunkSize);
        const batchRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: chunk })
          }
        );
        if (batchRes.status === 401) {
          return { ok: false, authRequired: true, error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.' };
        }
        if (!batchRes.ok) {
          const errJson = await batchRes.json().catch(() => null);
          return { ok: false, error: errJson?.error?.message || `Erro ao atualizar linhas na planilha (HTTP ${batchRes.status}).` };
        }
      }
    }

    if (appendRows.length > 0) {
      const appendRange = `${tabPrefix}!A:${lastColLetter}`;
      const appendRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: appendRows })
        }
      );
      if (appendRes.status === 401) {
        return { ok: false, authRequired: true, error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.' };
      }
      if (!appendRes.ok) {
        const errJson = await appendRes.json().catch(() => null);
        return { ok: false, error: errJson?.error?.message || `Erro ao adicionar novas linhas na planilha (HTTP ${appendRes.status}).` };
      }
    }

    return {
      ok: true,
      sheetName: resolved.title,
      addedCount: appendRows.length,
      updatedCount: updateData.length,
      skippedCount,
      updatedRows: appendRows.length + updateData.length
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erro de rede ao sincronizar com o Google Sheets.'
    };
  }
}

/**
 * Deletes ONLY ONE matching row from Google Sheets (never touches any other row!).
 */
export async function deleteRecordFromSheetsViaOAuth(
  spreadsheetId: string,
  sheetName: string | undefined,
  record: CommissionRecord,
  accessToken: string
): Promise<UpsertSyncResult> {
  try {
    const resolved = await getSheetMetaViaOAuth(spreadsheetId, sheetName, accessToken);
    if (resolved.error) {
      return { ok: false, authRequired: resolved.authRequired, error: resolved.error };
    }
    if (resolved.sheetId === undefined) {
      return { ok: false, error: 'Não foi possível localizar o ID da aba na planilha.' };
    }

    const tabPrefix = escapeSheetRangeName(resolved.title);
    const readRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabPrefix}!A:Z`)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' }
    );
    if (readRes.status === 401) {
      return { ok: false, authRequired: true, error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.' };
    }
    if (!readRes.ok) {
      return { ok: false, error: `Erro ao localizar linha para excluir (HTTP ${readRes.status}).` };
    }
    const readData = await readRes.json();
    const rawMatrix: any[][] = Array.isArray(readData?.values) ? readData.values : [];
    const colMap = resolveSheetColumnMap(rawMatrix[0]);
    const targetMeta = extractRecordMeta(record);
    const startIdx = colMap.hasHeader ? 1 : 0;

    let targetRowNum: number | null = null;
    for (let i = startIdx; i < rawMatrix.length; i++) {
      const sr = extractRowMeta(rawMatrix[i] || [], i + 1, colMap);
      if (sr.id && sr.id === targetMeta.id) {
        targetRowNum = sr.rowIndex;
        break;
      }
    }
    if (targetRowNum === null) {
      const strictMatches: number[] = [];
      for (let i = startIdx; i < rawMatrix.length; i++) {
        const sr = extractRowMeta(rawMatrix[i] || [], i + 1, colMap);
        if (sr.strict === targetMeta.strict) strictMatches.push(sr.rowIndex);
      }
      if (strictMatches.length === 1) targetRowNum = strictMatches[0];
    }

    if (targetRowNum === null) {
      return { ok: true, sheetName: resolved.title, deletedCount: 0 };
    }

    const delRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            {
              deleteDimension: {
                range: {
                  sheetId: resolved.sheetId,
                  dimension: 'ROWS',
                  startIndex: targetRowNum - 1,
                  endIndex: targetRowNum
                }
              }
            }
          ]
        })
      }
    );
    if (!delRes.ok) {
      const errJson = await delRes.json().catch(() => null);
      return { ok: false, error: errJson?.error?.message || `Erro ao excluir linha na planilha (HTTP ${delRes.status}).` };
    }
    return { ok: true, sheetName: resolved.title, deletedCount: 1 };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro de rede ao excluir linha no Google Sheets.' };
  }
}

export async function syncRecordsToSheetsViaOAuth(
  spreadsheetId: string,
  sheetName: string | undefined,
  records: CommissionRecord[],
  accessToken: string
): Promise<UpsertSyncResult> {
  return upsertRecordsToSheetsViaOAuth(spreadsheetId, sheetName, records, accessToken);
}

export async function fetchSheetMatrixViaWebApp(
  webAppUrl: string,
  sheetName?: string
): Promise<{ ok: boolean; rows?: any[][]; sheetName?: string; version?: string; error?: string }> {
  try {
    const trimmed = webAppUrl.trim();
    const sep = trimmed.includes('?') ? '&' : '?';
    const url = `${trimmed}${sep}action=read${sheetName ? `&sheetName=${encodeURIComponent(sheetName)}` : ''}&_t=${Date.now()}`;
    const res = await fetch(url, { redirect: 'follow', cache: 'no-store' });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: `Apps Script retornou HTTP ${res.status}.` };
    }
    if (text.trim().startsWith('<')) {
      return {
        ok: false,
        error: 'A URL do Apps Script pediu login Google. Reimplante como "Quem pode acessar: Qualquer pessoa".'
      };
    }
    const parsed = JSON.parse(text);
    if (parsed.status === 'error') {
      return { ok: false, error: parsed.message || 'Erro retornado pelo Apps Script.' };
    }
    return {
      ok: true,
      rows: Array.isArray(parsed.rows) ? parsed.rows : [],
      sheetName: parsed.sheetName,
      version: parsed.version ? String(parsed.version) : undefined
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha ao ler via Apps Script.' };
  }
}

const webAppVersionCache = new Map<string, { version: string; checkedAt: number }>();

async function verifyWebAppSupportsDynamicColumns(webAppUrl: string): Promise<{ ok: boolean; version?: string; error?: string }> {
  const key = webAppUrl.trim();
  const cached = webAppVersionCache.get(key);
  // Cache confirmed v3.2 for 5 minutes; always re-check older versions quickly so upgrades take effect immediately
  if (cached && cached.version === '3.2' && Date.now() - cached.checkedAt < 5 * 60 * 1000) {
    return { ok: true, version: cached.version };
  }
  const probe = await fetchSheetMatrixViaWebApp(key);
  if (!probe.ok) {
    return { ok: false, error: probe.error };
  }
  const ver = probe.version || '';
  webAppVersionCache.set(key, { version: ver, checkedAt: Date.now() });
  if (ver === '3.2') {
    return { ok: true, version: ver };
  }
  return {
    ok: false,
    version: ver,
    error: `Seu Apps Script está na versão antiga (${ver || 'v1/v2'}), que desloca colunas como Agente (J), OBS (L) e Parcelas (G). Gravação automática bloqueada para proteger sua planilha — copie o código v3.2 na aba Sincronização e crie uma "Nova implantação".`
  };
}

/**
 * Incremental upsert via Apps Script WebApp (action: "upsert").
 * Verifies v3.2 dynamic column mapping before writing so outdated scripts cannot corrupt Agente/OBS/Parcelas.
 */
export async function upsertRecordsToSheetsViaWebApp(
  webAppUrl: string,
  sheetName: string | undefined,
  recordsToUpsert: CommissionRecord[]
): Promise<UpsertSyncResult> {
  try {
    if (!recordsToUpsert.length) {
      return { ok: true, addedCount: 0, updatedCount: 0, skippedCount: 0, updatedRows: 0 };
    }
    const verCheck = await verifyWebAppSupportsDynamicColumns(webAppUrl);
    if (!verCheck.ok) {
      return { ok: false, error: verCheck.error };
    }
    const rows = recordsToUpsert.map((r) => formatRecordForSheetsApi(r, false));
    const recordsPayload = recordsToUpsert.map((r) => {
      const insertedIso = getInsertionDateIso(r);
      return {
        id: r.id,
        dataVencimento: formatIsoToBr(r.dataVencimentoNF),
        valor: Math.round((Number(r.valorComissao) || 0) * 100) / 100,
        clube: (r.clube || r.clienteNome || '-').trim(),
        atleta: (r.atleta || '-').trim(),
        tipoContrato: r.tipoContrato || r.servicoDescricao || 'Intermediação',
        nf: buildNfDisplay(r),
        parcelas: `${r.parcelaAtual || 1}/${r.totalParcelas || 1}`,
        pagamento: r.dataPagamento ? formatIsoToBr(r.dataPagamento) : (r.statusPagamento === 'Pago' ? 'Pago' : 'Pendente'),
        pagoOuNao: r.pagoOuNao || (r.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO'),
        agente: getAgentesString(r),
        dataContrato: formatIsoToBr(r.dataContrato || insertedIso),
        obs: (r.observacoes || '').replace(/[\r\n\t]/g, ' '),
        dataInsercao: insertedIso ? formatIsoToBr(insertedIso) : ''
      };
    });

    const res = await fetch(webAppUrl.trim(), {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'upsert',
        sheetName: sheetName || 'Página1',
        headers: SHEETS_HEADERS_WITH_ID,
        records: recordsPayload,
        rows
      })
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: `Apps Script retornou HTTP ${res.status}.` };
    }
    if (text.trim().startsWith('<')) {
      return {
        ok: false,
        error: 'A URL do Apps Script pediu login Google. Reimplante como "Quem pode acessar: Qualquer pessoa".'
      };
    }
    const parsed = JSON.parse(text);
    if (parsed.status === 'error') {
      return { ok: false, error: parsed.message || 'Erro retornado pelo Apps Script.' };
    }
    if (parsed.action && parsed.action !== 'upsert') {
      return {
        ok: false,
        error: 'Seu Apps Script ainda está na versão antiga. Copie o código v3.2 na aba Sincronização e crie uma "Nova implantação" na planilha.'
      };
    }
    return {
      ok: true,
      addedCount: parsed.added ?? 0,
      updatedCount: parsed.updated ?? 0,
      skippedCount: parsed.skipped ?? 0,
      updatedRows: (parsed.added ?? 0) + (parsed.updated ?? 0) || parsed.count || 0,
      sheetName: parsed.sheetName
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha ao gravar via Apps Script.' };
  }
}

export async function deleteRecordFromSheetsViaWebApp(
  webAppUrl: string,
  sheetName: string | undefined,
  record: CommissionRecord
): Promise<UpsertSyncResult> {
  try {
    const res = await fetch(webAppUrl.trim(), {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'delete',
        sheetName: sheetName || 'Página1',
        id: record.id,
        record: {
          id: record.id,
          dataVencimento: formatIsoToBr(record.dataVencimentoNF),
          valor: Math.round((Number(record.valorComissao) || 0) * 100) / 100,
          clube: (record.clube || record.clienteNome || '-').trim(),
          atleta: (record.atleta || '-').trim(),
          tipoContrato: record.tipoContrato || record.servicoDescricao || 'Intermediação',
          parcelas: `${record.parcelaAtual || 1}/${record.totalParcelas || 1}`,
          agente: getAgentesString(record)
        },
        row: formatRecordForSheetsApi(record, false)
      })
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: `Apps Script retornou HTTP ${res.status}.` };
    if (text.trim().startsWith('<')) {
      return { ok: false, error: 'A URL do Apps Script pediu login Google. Reimplante como "Quem pode acessar: Qualquer pessoa".' };
    }
    const parsed = JSON.parse(text);
    if (parsed.status === 'error') return { ok: false, error: parsed.message || 'Erro ao excluir no Apps Script.' };
    return { ok: true, deletedCount: parsed.deleted ?? 0, sheetName: parsed.sheetName };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha ao excluir via Apps Script.' };
  }
}

export async function syncRecordsToSheetsViaWebApp(
  webAppUrl: string,
  sheetName: string | undefined,
  records: CommissionRecord[]
): Promise<UpsertSyncResult> {
  return upsertRecordsToSheetsViaWebApp(webAppUrl, sheetName, records);
}

export async function testWebAppDirectly(
  webAppUrl: string
): Promise<{ ok: boolean; sheetName?: string; rowCount?: number; version?: string; message?: string; error?: string }> {
  const trimmed = webAppUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Cole a URL completa do Apps Script (terminada em /exec).' };
  }
  if (!trimmed.includes('script.google.com/macros/')) {
    return { ok: false, error: 'Esta não parece ser uma URL válida do Google Apps Script (script.google.com/macros/s/.../exec).' };
  }
  if (!trimmed.includes('/exec')) {
    return { ok: false, error: 'Use a URL da implantação final (terminada em /exec), e não o link de teste (/dev) ou do editor.' };
  }
  const result = await fetchSheetMatrixViaWebApp(trimmed);
  if (!result.ok) {
    return { ok: false, error: result.error };
  }
  const rowCount = Math.max(0, (result.rows?.length || 1) - 1);
  if (result.version === '3.2') {
    return {
      ok: true,
      sheetName: result.sheetName,
      rowCount,
      version: result.version,
      message: `Conexão v3.2 (mapeamento dinâmico + incremental) confirmada! Aba "${result.sheetName || 'ativa'}" (${rowCount} linhas).`
    };
  }
  if (result.version === '3.1' || result.version === '3.0') {
    return {
      ok: true,
      sheetName: result.sheetName,
      rowCount,
      version: result.version,
      message: `Conexão v${result.version} ativa na aba "${result.sheetName || 'ativa'}" (${rowCount} linhas). Recomendado atualizar para v3.2 para respeitar a coluna Agente (J).`
    };
  }
  return {
    ok: true,
    sheetName: result.sheetName,
    rowCount,
    version: result.version,
    message: `Conectado à aba "${result.sheetName || 'ativa'}" (${rowCount} linhas), mas o script é antigo. Atualize para o código v3.2 (Nova implantação).`
  };
}
