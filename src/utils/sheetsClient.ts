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
