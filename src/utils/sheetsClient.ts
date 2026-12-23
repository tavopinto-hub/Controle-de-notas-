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
    // Last separator determines decimal mark:
    // "88.888,89" -> comma after dot -> PT-BR
    // "88,888.89" -> dot after comma -> EN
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

export const parsePtBrDate = (dateStr: any): string => {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const str = dateStr.trim();
  const parts = str.split('/');
  if (parts.length === 3) {
    let [day, month, year] = parts;
    if (year.length === 2) year = '20' + year;
    if (day.length === 1) day = '0' + day;
    if (month.length === 1) month = '0' + month;
    if (year.length === 4) return `${year}-${month}-${day}`;
  }
  if (str.match(/^\d{4}-\d{2}-\d{2}$/)) return str;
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

/**
 * Parses a 2D array of Google Sheet rows (columns A..M) into CommissionRecord objects.
 * Schema:
 * 0(A): DATA | 1(B): VALOR MMB | 2(C): Clube | 3(D): Atleta | 4(E): Tipo de contrato
 * 5(F): NF | 6(G): Parcelas | 7(H): Pagamento | 8(I): PAGO OU NÃO | 9(J): Data do contrato
 * 10(K): OBS | 11(L): ID_APP (optional) | 12(M): DATA_INSERCAO (optional)
 */
export function parseSheetMatrixToRecords(rows: any[][]): CommissionRecord[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const records: CommissionRecord[] = [];
  const startIndex = (() => {
    const firstRow = rows[0] || [];
    const headerStr = firstRow.map((c) => String(c || '').toUpperCase()).join(' ');
    if (headerStr.includes('VALOR MMB') || headerStr.includes('CLUBE') || headerStr.includes('ATLETA') || headerStr.includes('DATA')) {
      return 1;
    }
    return 0;
  })();

  const occurrenceCounter = new Map<string, number>();

  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i] || [];
    const dataVenc = parsePtBrDate(String(row[0] ?? ''));
    const valor = parsePtBrNumber(row[1]);
    const clube = String(row[2] ?? '').trim();
    const atleta = String(row[3] ?? '').trim();
    const tipoContrato = String(row[4] ?? '').trim();
    const nfInfo = String(row[5] ?? '').trim();
    const parcelas = String(row[6] ?? '').trim();
    const pagamentoInfo = String(row[7] ?? '').trim();
    const pagoOuNaoVal = String(row[8] ?? '').trim();
    const dataContrato = parsePtBrDate(String(row[9] ?? ''));
    const obs = String(row[10] ?? '').trim();
    const rowId = String(row[11] ?? '').trim();
    const dataInsercao = parsePtBrDate(String(row[12] ?? ''));

    if (!clube && !atleta && !valor && !dataVenc) continue;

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
    const naturalFp = `${dataVenc}_${cleanTextKey(clube)}_${cleanTextKey(atleta)}_${parcelaAtual}/${totalParcelas}_${cleanTextKey(tipoContrato)}_${cleanTextKey(obs.slice(0, 24))}`;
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
      pagoOuNao: isPaid ? 'SIM (PAGO)' : 'NÃO',
      dataPagamento: isPaid ? (parsePtBrDate(pagamentoInfo) || dataVenc) : '',
      observacoes: obs || '',
      criadoEm: dataInsercao || '',
      parcelaAtual,
      totalParcelas
    });
  }

  return records;
}

/**
 * Merges records imported from Google Sheets into current App records without duplicating,
 * while repairing previously zeroed Sheet records and reflecting edits/additions from Google Sheets.
 */
export function mergeSheetRecordsWithAppRecords(
  appRecords: CommissionRecord[],
  sheetRecords: CommissionRecord[]
): { merged: CommissionRecord[]; addedCount: number; updatedCount: number; removedIds: string[]; hasChanges: boolean } {
  if (!sheetRecords.length) {
    return { merged: appRecords, addedCount: 0, updatedCount: 0, removedIds: [], hasChanges: false };
  }

  const buildStrictFingerprint = (r: CommissionRecord) => {
    const dt = (r.dataVencimentoNF || '').substring(0, 7);
    const val = Math.round((r.valorComissao || 0) * 100);
    const club = cleanTextKey(r.clube || r.clienteNome);
    const ath = cleanTextKey(r.atleta);
    const parc = `${r.parcelaAtual || 1}/${r.totalParcelas || 1}`;
    const tipo = cleanTextKey(r.tipoContrato);
    return `${dt}|${val}|${club}|${ath}|${parc}|${tipo}`;
  };

  const buildLooseFingerprint = (r: CommissionRecord) => {
    const dt = (r.dataVencimentoNF || '').substring(0, 10);
    const val = Math.round((r.valorComissao || 0) * 100);
    const club = cleanTextKey(r.clube || r.clienteNome);
    const ath = cleanTextKey(r.atleta);
    const parc = `${r.parcelaAtual || 1}/${r.totalParcelas || 1}`;
    return `${dt}|${val}|${club}|${ath}|${parc}`;
  };

  const buildNaturalKeyNoVal = (r: CommissionRecord) => {
    const dt = (r.dataVencimentoNF || '').substring(0, 7);
    const club = cleanTextKey(r.clube || r.clienteNome);
    const ath = cleanTextKey(r.atleta);
    const parc = `${r.parcelaAtual || 1}/${r.totalParcelas || 1}`;
    return `${dt}|${club}|${ath}|${parc}`;
  };

  // Clone App records and track natural key frequencies
  const result = appRecords.map((r) => ({ ...r }));
  const matchedAppIds = new Set<string>();

  const appNaturalCount = new Map<string, number>();
  const sheetNaturalCount = new Map<string, number>();
  result.forEach((r) => {
    const nk = buildNaturalKeyNoVal(r);
    appNaturalCount.set(nk, (appNaturalCount.get(nk) || 0) + 1);
  });
  sheetRecords.forEach((r) => {
    const nk = buildNaturalKeyNoVal(r);
    sheetNaturalCount.set(nk, (sheetNaturalCount.get(nk) || 0) + 1);
  });

  const findMatchingAppRecord = (sRec: CommissionRecord): CommissionRecord | undefined => {
    // 1. Exact ID match (ID_APP or deterministic sheet id)
    const byIdMatch = result.find((r) => r.id === sRec.id && !matchedAppIds.has(r.id));
    if (byIdMatch) return byIdMatch;

    // 2. Strict fingerprint match (includes value + tipo)
    const strictFp = buildStrictFingerprint(sRec);
    const byStrictMatch = result.find((r) => !matchedAppIds.has(r.id) && buildStrictFingerprint(r) === strictFp);
    if (byStrictMatch) return byStrictMatch;

    // 3. Loose fingerprint match (same date, value, clube, atleta, parcela; ignores blank/edited tipoContrato)
    const looseFp = buildLooseFingerprint(sRec);
    const byLooseMatch = result.find((r) => !matchedAppIds.has(r.id) && buildLooseFingerprint(r) === looseFp);
    if (byLooseMatch) return byLooseMatch;

    // 4. Repair corrupted 0-value records OR unambiguous 1-to-1 value edit
    const nk = buildNaturalKeyNoVal(sRec);
    const zeroRepairMatch = result.find(
      (r) => !matchedAppIds.has(r.id) && buildNaturalKeyNoVal(r) === nk && (r.valorComissao || 0) === 0 && (sRec.valorComissao || 0) > 0
    );
    if (zeroRepairMatch) return zeroRepairMatch;

    if (appNaturalCount.get(nk) === 1 && sheetNaturalCount.get(nk) === 1) {
      const singleNaturalMatch = result.find((r) => !matchedAppIds.has(r.id) && buildNaturalKeyNoVal(r) === nk);
      if (singleNaturalMatch) return singleNaturalMatch;
    }

    return undefined;
  };

  let addedCount = 0;
  let updatedCount = 0;

  for (const sRec of sheetRecords) {
    const existing = findMatchingAppRecord(sRec);

    if (existing) {
      matchedAppIds.add(existing.id);

      const sheetVal = sRec.valorComissao || 0;
      const appVal = existing.valorComissao || 0;
      const shouldUpdateVal =
        (sheetVal > 0 && Math.abs(appVal - sheetVal) > 0.01) ||
        (appVal === 0 && sheetVal === 0 ? false : Math.abs(appVal - sheetVal) > 0.01 && sheetVal > 0);

      const changed =
        existing.statusNF !== sRec.statusNF ||
        (sRec.numeroNF && existing.numeroNF !== sRec.numeroNF) ||
        existing.statusPagamento !== sRec.statusPagamento ||
        (sRec.pagoOuNao && existing.pagoOuNao !== sRec.pagoOuNao) ||
        (sRec.dataPagamento && existing.dataPagamento !== sRec.dataPagamento) ||
        shouldUpdateVal ||
        (sRec.dataVencimentoNF && existing.dataVencimentoNF !== sRec.dataVencimentoNF) ||
        (sRec.clube && sRec.clube !== '-' && existing.clube !== sRec.clube) ||
        (sRec.atleta && sRec.atleta !== '-' && existing.atleta !== sRec.atleta) ||
        (sRec.tipoContrato && existing.tipoContrato !== sRec.tipoContrato) ||
        (sRec.observacoes && existing.observacoes !== sRec.observacoes);

      if (changed) {
        existing.statusNF = sRec.statusNF;
        existing.numeroNF = sRec.numeroNF || existing.numeroNF;
        existing.statusPagamento = sRec.statusPagamento;
        existing.pagoOuNao = sRec.pagoOuNao;
        existing.dataPagamento = sRec.dataPagamento || (sRec.statusPagamento === 'Pago' ? existing.dataPagamento : '');
        if (sheetVal > 0 || appVal === 0) {
          existing.valorComissao = sheetVal;
          if (!existing.valorBaseContrato || existing.percentualComissao === 100) {
            existing.valorBaseContrato = sheetVal;
          }
        }
        existing.dataVencimentoNF = sRec.dataVencimentoNF || existing.dataVencimentoNF;
        existing.clube = sRec.clube !== '-' ? sRec.clube : existing.clube;
        existing.atleta = sRec.atleta !== '-' ? sRec.atleta : existing.atleta;
        existing.clienteNome = existing.clube || sRec.clienteNome;
        existing.tipoContrato = sRec.tipoContrato || existing.tipoContrato;
        existing.dataContrato = sRec.dataContrato || existing.dataContrato;
        existing.observacoes = sRec.observacoes || existing.observacoes;
        if (!existing.criadoEm && sRec.criadoEm) {
          existing.criadoEm = sRec.criadoEm;
        }
        existing.parcelaAtual = sRec.parcelaAtual || existing.parcelaAtual;
        existing.totalParcelas = sRec.totalParcelas || existing.totalParcelas;
        updatedCount++;
      }
    } else {
      result.unshift(sRec);
      matchedAppIds.add(sRec.id);
      addedCount++;
    }
  }

  // Clean up any leftover 0-value duplicate records when a positive record exists for the same (month|club|ath|parc)
  const positiveNaturalKeys = new Set<string>();
  result.forEach((r) => {
    if ((r.valorComissao || 0) > 0) {
      positiveNaturalKeys.add(buildNaturalKeyNoVal(r));
    }
  });

  const removedIds: string[] = [];
  const cleanedResult = result.filter((r) => {
    if ((r.valorComissao || 0) === 0 && positiveNaturalKeys.has(buildNaturalKeyNoVal(r))) {
      removedIds.push(r.id);
      return false;
    }
    return true;
  });

  return {
    merged: cleanedResult,
    addedCount,
    updatedCount,
    removedIds,
    hasChanges: addedCount > 0 || updatedCount > 0 || removedIds.length > 0
  };
}

export async function fetchSheetRecordsDirectly(spreadsheetId: string): Promise<CommissionRecord[]> {
  const gvizUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:json`;
  const res = await fetch(gvizUrl);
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

  const rows = json.table?.rows || [];
  const matrix: any[][] = rows.map((r: any) => {
    const rowArr: any[] = [];
    for (let col = 0; col < 13; col++) {
      if (!r.c || !r.c[col]) {
        rowArr.push('');
      } else {
        rowArr.push(r.c[col].f !== undefined && r.c[col].f !== null ? r.c[col].f : (r.c[col].v ?? ''));
      }
    }
    return rowArr;
  });

  return parseSheetMatrixToRecords(matrix);
}

// ---------- Direct Browser 2-Way Google Sheets Sync (works on Vercel & AI Studio) ----------

export const SHEETS_HEADERS_WITH_ID = [
  'DATA',
  'VALOR MMB',
  'Clube',
  'Atleta',
  'Tipo de contrato',
  'NF',
  'Parcelas',
  'Pagamento',
  'PAGO OU NÃO',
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

/**
 * Formats a CommissionRecord into the exact 13-column master Google Sheet row (A..M).
 * Uses a real JS number for VALOR MMB (works in every spreadsheet locale and SUM formulas),
 * prefixes Parcelas with an apostrophe for USER_ENTERED so "1/3" never turns into a date,
 * and stores DATA_INSERCAO in column M.
 */
export function formatRecordForSheetsApi(rec: CommissionRecord, forceLiteralPrefix: boolean = false): (string | number)[] {
  const clube = (rec.clube || rec.clienteNome || '-').trim();
  const atleta = (rec.atleta || '-').trim();
  const parcText = `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`;
  const valorNum = Math.round((Number(rec.valorComissao) || 0) * 100) / 100;
  const insertedIso = getInsertionDateIso(rec);
  return [
    formatIsoToBr(rec.dataVencimentoNF),
    valorNum,
    clube,
    atleta,
    rec.tipoContrato || rec.servicoDescricao || 'Intermediação',
    buildNfDisplay(rec),
    forceLiteralPrefix ? `'${parcText}` : parcText,
    rec.dataPagamento ? formatIsoToBr(rec.dataPagamento) : (rec.statusPagamento === 'Pago' ? 'Pago' : 'Pendente'),
    rec.pagoOuNao || (rec.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO'),
    formatIsoToBr(rec.dataContrato || insertedIso),
    (rec.observacoes || '').replace(/[\r\n\t]/g, ' '),
    rec.id,
    insertedIso ? formatIsoToBr(insertedIso) : ''
  ];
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
  id: string;
}) => {
  const month = (row.dataVencimento || '').slice(0, 7);
  const fullDate = (row.dataVencimento || '').slice(0, 10);
  const club = cleanTextKey(row.clube);
  const ath = cleanTextKey(row.atleta);
  const tipo = cleanTextKey(row.tipo);
  return {
    strict: `${month}|${row.valorCents}|${club}|${ath}|${row.parcela}|${tipo}`,
    loose: `${fullDate}|${row.valorCents}|${club}|${ath}|${row.parcela}`,
    natural: `${month}|${club}|${ath}|${row.parcela}`
  };
};

const extractRowMeta = (rawRow: any[], rowIndex1Based: number) => {
  const dataVenc = parsePtBrDate(String(rawRow[0] ?? ''));
  const valor = parsePtBrNumber(rawRow[1]);
  const valorCents = Math.round(valor * 100);
  const clube = String(rawRow[2] ?? '').trim();
  const atleta = String(rawRow[3] ?? '').trim();
  const tipo = String(rawRow[4] ?? '').trim();
  const nf = String(rawRow[5] ?? '').trim();
  const parcRaw = String(rawRow[6] ?? '').trim();
  let parcelaAtual = 1;
  let totalParcelas = 1;
  const m = parcRaw.match(/(\d+)\s*(?:de|\/)\s*(\d+)/i);
  if (m) {
    parcelaAtual = parseInt(m[1], 10);
    totalParcelas = parseInt(m[2], 10);
  }
  const parcela = `${parcelaAtual}/${totalParcelas}`;
  const pagamento = String(rawRow[7] ?? '').trim();
  const pagoOuNao = String(rawRow[8] ?? '').trim();
  const dataContrato = parsePtBrDate(String(rawRow[9] ?? ''));
  const obs = String(rawRow[10] ?? '').trim();
  const id = String(rawRow[11] ?? '').trim();
  const dataInsercao = parsePtBrDate(String(rawRow[12] ?? ''));

  const fps = buildRowFingerprints({ dataVencimento: dataVenc, valorCents, clube, atleta, parcela, tipo, id });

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
  const dataInsercao = getInsertionDateIso(rec);
  const dataContrato = (rec.dataContrato || dataInsercao || '').slice(0, 10);
  const obs = (rec.observacoes || '').replace(/[\r\n\t]/g, ' ').trim();
  const id = rec.id;

  const fps = buildRowFingerprints({ dataVencimento: dataVenc, valorCents, clube, atleta, parcela, tipo, id });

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
  sheetRow: ReturnType<typeof extractRowMeta>,
  recMeta: ReturnType<typeof extractRecordMeta>
): boolean => {
  if (sheetRow.valorCents !== recMeta.valorCents) {
    // Never treat a missing/0 app value as overwriting a positive sheet value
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
  // Never overwrite a CBF contract PDF link in column I with a status label
  if (!isLinkValue(sheetRow.pagoOuNao)) {
    if (
      normalizeStatusDefault(sheetRow.pagoOuNao, ['nao', 'naopago', 'pendente']) !==
      normalizeStatusDefault(recMeta.pagoOuNao, ['nao', 'naopago', 'pendente'])
    ) {
      return true;
    }
  }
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
    const range = `${escapeSheetRangeName(resolved.title)}!A:M`;
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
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
 * TRUE INCREMENTAL 2-WAY UPSERT (OAuth API v4):
 * - NEVER clears or overwrites the whole spreadsheet!
 * - Reads live rows (A:M), matches each target record against existing rows
 *   (ID_APP -> strict fingerprint -> loose fingerprint -> unique natural key).
 * - Existing matching row with changes  -> updates ONLY that single row in place.
 * - Existing matching row with NO change -> SKIPS (0 writes, 0 duplicates).
 * - Brand-new record NOT in sheet        -> APPENDS ONLY that row at the bottom.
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

    // 1. Read current live sheet (A:M)
    const readRange = `${tabPrefix}!A:M`;
    const readRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(readRange)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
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

    // 2. Preserve Row 1 header; create if empty, fill L1="ID_APP" and M1="DATA_INSERCAO" only if blank
    let startDataRowIdx = 0; // 0-based index into rawMatrix
    if (rawMatrix.length === 0) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabPrefix}!A1:M1`)}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: [SHEETS_HEADERS_WITH_ID] })
        }
      );
      startDataRowIdx = 1;
    } else {
      const headerRow = rawMatrix[0] || [];
      const headerStr = headerRow.map((c) => String(c || '').toUpperCase()).join(' ');
      if (headerStr.includes('VALOR MMB') || headerStr.includes('CLUBE') || headerStr.includes('ATLETA') || headerStr.includes('DATA')) {
        startDataRowIdx = 1;
        const headerPatches: Array<{ range: string; values: string[][] }> = [];
        if (!String(headerRow[11] || '').trim()) {
          headerPatches.push({ range: `${tabPrefix}!L1`, values: [['ID_APP']] });
        }
        if (!String(headerRow[12] || '').trim()) {
          headerPatches.push({ range: `${tabPrefix}!M1`, values: [['DATA_INSERCAO']] });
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
    }

    // 3. Index all live sheet rows
    const liveRows: ReturnType<typeof extractRowMeta>[] = [];
    const sheetNaturalCount = new Map<string, number>();
    for (let i = startDataRowIdx; i < rawMatrix.length; i++) {
      const row = rawMatrix[i] || [];
      const meta = extractRowMeta(row, i + 1); // 1-based sheet row number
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
      // 1. Exact ID_APP match
      const byId = liveRows.find((sr) => sr.id && sr.id === meta.id && !usedSheetRowNums.has(sr.rowIndex));
      if (byId) return byId;
      // 2. Strict fingerprint (month + value + clube + atleta + parcela + tipo)
      const byStrict = liveRows.find((sr) => sr.strict === meta.strict && !usedSheetRowNums.has(sr.rowIndex));
      if (byStrict) return byStrict;
      // 3. Loose fingerprint (exact date + value + clube + atleta + parcela)
      const byLoose = liveRows.find((sr) => sr.loose === meta.loose && !usedSheetRowNums.has(sr.rowIndex));
      if (byLoose) return byLoose;
      // 4. Unambiguous 1-to-1 natural key (same month + clube + atleta + parcela)
      if (sheetNaturalCount.get(meta.natural) === 1 && incomingNaturalCount.get(meta.natural) === 1) {
        const byNat = liveRows.find((sr) => sr.natural === meta.natural && !usedSheetRowNums.has(sr.rowIndex));
        if (byNat) return byNat;
      }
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
          const rowValues = formatRecordForSheetsApi(rec, true);
          // Never accidentally overwrite a positive sheet value with 0!
          if (match.valorCents > 0 && meta.valorCents === 0) {
            rowValues[1] = match.valorCents / 100;
          }
          // Never overwrite an existing contract PDF link in column I
          if (isLinkValue(match.pagoOuNao)) {
            rowValues[8] = match.pagoOuNao;
          }
          // Preserve existing insertion date if already recorded on the sheet
          if (match.dataInsercao) {
            rowValues[12] = formatIsoToBr(match.dataInsercao);
          }
          updateData.push({
            range: `${tabPrefix}!A${match.rowIndex}:M${match.rowIndex}`,
            values: [rowValues]
          });
        } else {
          // Content is already identical: only backfill column L (ID_APP) or M (DATA_INSERCAO) if blank, never touching A:K!
          if (!match.id) {
            idBackfillData.push({
              range: `${tabPrefix}!L${match.rowIndex}`,
              values: [[rec.id]]
            });
          }
          if (!match.dataInsercao && meta.dataInsercao) {
            idBackfillData.push({
              range: `${tabPrefix}!M${match.rowIndex}`,
              values: [[formatIsoToBr(meta.dataInsercao)]]
            });
          }
          skippedCount++;
        }
      } else {
        appendRows.push(formatRecordForSheetsApi(rec, true));
      }
    }

    // 4. Apply targeted in-place row updates + silent ID_APP/DATA_INSERCAO cell backfills via batchUpdate (chunks of 100)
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
            body: JSON.stringify({
              valueInputOption: 'USER_ENTERED',
              data: chunk
            })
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

    // 5. Append ONLY truly new rows at the bottom (never touches existing rows!)
    if (appendRows.length > 0) {
      const appendRange = `${tabPrefix}!A:M`;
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
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabPrefix}!A:L`)}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (readRes.status === 401) {
      return { ok: false, authRequired: true, error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.' };
    }
    if (!readRes.ok) {
      return { ok: false, error: `Erro ao localizar linha para excluir (HTTP ${readRes.status}).` };
    }
    const readData = await readRes.json();
    const rawMatrix: any[][] = Array.isArray(readData?.values) ? readData.values : [];
    const targetMeta = extractRecordMeta(record);

    let targetRowNum: number | null = null;
    for (let i = 1; i < rawMatrix.length; i++) {
      const sr = extractRowMeta(rawMatrix[i] || [], i + 1);
      if (sr.id && sr.id === targetMeta.id) {
        targetRowNum = sr.rowIndex;
        break;
      }
    }
    if (targetRowNum === null) {
      const strictMatches = [];
      for (let i = 1; i < rawMatrix.length; i++) {
        const sr = extractRowMeta(rawMatrix[i] || [], i + 1);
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

// Keep safe wrapper pointing to incremental upsert so full-sheet wipe never happens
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
    const url = `${trimmed}${sep}action=read${sheetName ? `&sheetName=${encodeURIComponent(sheetName)}` : ''}`;
    const res = await fetch(url, { redirect: 'follow' });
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

/**
 * Incremental upsert via Apps Script WebApp (action: "upsert").
 * Never clears the sheet and never duplicates existing rows.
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
    const rows = recordsToUpsert.map((r) => formatRecordForSheetsApi(r, false));
    const res = await fetch(webAppUrl.trim(), {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'upsert',
        sheetName: sheetName || 'Página1',
        headers: SHEETS_HEADERS_WITH_ID,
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
        error: 'Seu Apps Script ainda está na versão antiga. Copie o código v3.0 na aba Sincronização e crie uma "Nova implantação" na planilha.'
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
  if (result.version === '3.1') {
    return {
      ok: true,
      sheetName: result.sheetName,
      rowCount,
      version: result.version,
      message: `Conexão v3.1 (incremental + DATA_INSERCAO) confirmada! Aba "${result.sheetName || 'ativa'}" (${rowCount} linhas).`
    };
  }
  if (result.version === '3.0') {
    return {
      ok: true,
      sheetName: result.sheetName,
      rowCount,
      version: result.version,
      message: `Conexão v3.0 (incremental) ativa na aba "${result.sheetName || 'ativa'}" (${rowCount} linhas). Atualize para v3.1 se quiser gravar também a coluna DATA_INSERCAO.`
    };
  }
  return {
    ok: true,
    sheetName: result.sheetName,
    rowCount,
    version: result.version,
    message: `Conectado à aba "${result.sheetName || 'ativa'}" (${rowCount} linhas), mas o script é antigo. Atualize para o código v3.1 (Nova implantação) para evitar duplicidades.`
  };
}


