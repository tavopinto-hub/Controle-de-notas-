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
 * Parses a 2D array of Google Sheet rows (columns A..L) into CommissionRecord objects.
 * Schema:
 * 0(A): DATA | 1(B): VALOR MMB | 2(C): Clube | 3(D): Atleta | 4(E): Tipo de contrato
 * 5(F): NF | 6(G): Parcelas | 7(H): Pagamento | 8(I): PAGO OU NÃO | 9(J): Data do contrato
 * 10(K): OBS | 11(L): ID_APP (optional)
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
      criadoEm: new Date().toISOString(),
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
    for (let col = 0; col < 12; col++) {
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
  'ID_APP'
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
 * Formats a CommissionRecord into the exact 12-column master Google Sheet row (A..L).
 * Uses a real JS number for VALOR MMB (works in every spreadsheet locale and SUM formulas)
 * and prefixes Parcelas with an apostrophe for USER_ENTERED so "1/3" never turns into a date.
 */
export function formatRecordForSheetsApi(rec: CommissionRecord, forceLiteralPrefix: boolean = false): (string | number)[] {
  const clube = (rec.clube || rec.clienteNome || '-').trim();
  const atleta = (rec.atleta || '-').trim();
  const parcText = `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`;
  const valorNum = Math.round((Number(rec.valorComissao) || 0) * 100) / 100;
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
    formatIsoToBr(rec.dataContrato || rec.criadoEm?.split('T')[0]),
    (rec.observacoes || '').replace(/[\r\n\t]/g, ' '),
    rec.id
  ];
}

const escapeSheetRangeName = (sheetName: string): string => {
  const escaped = sheetName.replace(/'/g, "''");
  return `'${escaped}'`;
};

async function resolveSheetTitleViaOAuth(
  spreadsheetId: string,
  preferredName: string | undefined,
  accessToken: string
): Promise<{ title: string; authRequired?: boolean; error?: string }> {
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` }
    }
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
      authRequired: false,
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
  const titles: string[] = (metaJson?.sheets || [])
    .map((s: any) => s?.properties?.title)
    .filter((t: any): t is string => typeof t === 'string' && t.length > 0);

  if (titles.length === 0) {
    return { title: preferredName || 'Página1' };
  }

  if (preferredName) {
    const exact = titles.find((t) => t === preferredName);
    if (exact) return { title: exact };
    const caseInsensitive = titles.find((t) => t.toLowerCase() === preferredName.toLowerCase());
    if (caseInsensitive) return { title: caseInsensitive };
  }

  return { title: titles[0] };
}

export async function fetchSheetMatrixViaOAuth(
  spreadsheetId: string,
  sheetName: string | undefined,
  accessToken: string
): Promise<{ ok: boolean; rows?: any[][]; sheetName?: string; authRequired?: boolean; error?: string }> {
  try {
    const resolved = await resolveSheetTitleViaOAuth(spreadsheetId, sheetName, accessToken);
    if (resolved.error) {
      return { ok: false, authRequired: resolved.authRequired, error: resolved.error };
    }

    const range = `${escapeSheetRangeName(resolved.title)}!A:L`;
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
      {
        headers: { Authorization: `Bearer ${accessToken}` }
      }
    );

    if (res.status === 401) {
      return {
        ok: false,
        authRequired: true,
        error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.'
      };
    }
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return {
        ok: false,
        error: errJson?.error?.message || `Erro ao ler a planilha via Google API (HTTP ${res.status}).`
      };
    }

    const data = await res.json();
    return {
      ok: true,
      rows: Array.isArray(data?.values) ? data.values : [],
      sheetName: resolved.title
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro de rede ao ler Google Sheets.' };
  }
}

export async function syncRecordsToSheetsViaOAuth(
  spreadsheetId: string,
  sheetName: string | undefined,
  records: CommissionRecord[],
  accessToken: string
): Promise<{ ok: boolean; sheetName?: string; updatedRows?: number; authRequired?: boolean; error?: string }> {
  try {
    if (!records.length) {
      return {
        ok: false,
        error: 'Lista vazia — planilha mantida intacta por segurança.'
      };
    }

    const resolved = await resolveSheetTitleViaOAuth(spreadsheetId, sheetName, accessToken);
    if (resolved.error) {
      return { ok: false, authRequired: resolved.authRequired, error: resolved.error };
    }

    const tabPrefix = escapeSheetRangeName(resolved.title);

    // 1. Preserve user's existing header row (A1:L1); only fill L1 = "ID_APP" if blank
    const headerRange = `${tabPrefix}!A1:L1`;
    const headRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(headerRange)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (headRes.status === 401) {
      return {
        ok: false,
        authRequired: true,
        error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.'
      };
    }
    const headJson = headRes.ok ? await headRes.json().catch(() => null) : null;
    const existingHeaders: any[] = headJson?.values?.[0] || [];

    if (existingHeaders.length === 0) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(headerRange)}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ values: [SHEETS_HEADERS_WITH_ID] })
        }
      );
    } else if (!String(existingHeaders[11] || '').trim()) {
      const colLRange = `${tabPrefix}!L1`;
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(colLRange)}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ values: [['ID_APP']] })
        }
      );
    }

    // 2. Clear only data rows (A2:L) while keeping Row 1 headers untouched
    const clearRange = `${tabPrefix}!A2:L`;
    const clearRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({})
      }
    );
    if (clearRes.status === 401) {
      return {
        ok: false,
        authRequired: true,
        error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.'
      };
    }

    // 3. Write all records starting at A2
    const rows = records.map((r) => formatRecordForSheetsApi(r, true));
    const writeRange = `${tabPrefix}!A2`;
    const writeRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ values: rows })
      }
    );

    if (writeRes.status === 401) {
      return {
        ok: false,
        authRequired: true,
        error: 'Sua sessão Google expirou. Clique em "Entrar com Google" novamente.'
      };
    }
    if (!writeRes.ok) {
      const errJson = await writeRes.json().catch(() => null);
      return {
        ok: false,
        error: errJson?.error?.message || `Erro ao gravar na planilha via Google API (HTTP ${writeRes.status}).`
      };
    }

    return {
      ok: true,
      sheetName: resolved.title,
      updatedRows: rows.length
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erro de rede ao gravar no Google Sheets.'
    };
  }
}

export async function fetchSheetMatrixViaWebApp(
  webAppUrl: string,
  sheetName?: string
): Promise<{ ok: boolean; rows?: any[][]; sheetName?: string; error?: string }> {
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
      sheetName: parsed.sheetName
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha ao ler via Apps Script.' };
  }
}

export async function syncRecordsToSheetsViaWebApp(
  webAppUrl: string,
  sheetName: string | undefined,
  records: CommissionRecord[]
): Promise<{ ok: boolean; updatedRows?: number; sheetName?: string; error?: string }> {
  try {
    if (!records.length) {
      return { ok: false, error: 'Lista vazia — planilha mantida intacta por segurança.' };
    }
    const rows = records.map((r) => formatRecordForSheetsApi(r, false));
    const res = await fetch(webAppUrl.trim(), {
      method: 'POST',
      redirect: 'follow',
      // text/plain prevents CORS preflight errors while Apps Script parses JSON cleanly
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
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
    return {
      ok: true,
      updatedRows: parsed.count ?? rows.length,
      sheetName: parsed.sheetName
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha ao gravar via Apps Script.' };
  }
}

export async function testWebAppDirectly(
  webAppUrl: string
): Promise<{ ok: boolean; sheetName?: string; rowCount?: number; message?: string; error?: string }> {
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
  return {
    ok: true,
    sheetName: result.sheetName,
    rowCount,
    message: `Conexão confirmada! Aba "${result.sheetName || 'ativa'}" (${rowCount} linhas).`
  };
}

