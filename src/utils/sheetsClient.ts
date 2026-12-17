import { CommissionRecord, StatusNF, StatusPagamento } from '../types';

export const parsePtBrNumber = (val: any): number => {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (!val) return 0;
  const str = String(val).replace(/[R$\s%]/g, '').trim();
  if (!str) return 0;
  if (str.includes(',') && str.includes('.')) {
    return parseFloat(str.replace(/\./g, '').replace(',', '.')) || 0;
  }
  if (str.includes(',')) {
    return parseFloat(str.replace(',', '.')) || 0;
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

    const fingerprint = `${dataVenc}_${valor}_${cleanTextKey(clube)}_${cleanTextKey(atleta)}_${parcelaAtual}/${totalParcelas}_${cleanTextKey(tipoContrato)}`;
    const resolvedId = rowId || `sheet-${simpleHash(fingerprint)}-${i}`;

    records.push({
      id: resolvedId,
      numeroContrato: `CT-MBS-${String(i + 1).padStart(3, '0')}`,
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
 * Merges records imported from Google Sheets into current App records without duplicating
 * and while reflecting edits/additions made directly in Google Sheets.
 */
export function mergeSheetRecordsWithAppRecords(
  appRecords: CommissionRecord[],
  sheetRecords: CommissionRecord[]
): { merged: CommissionRecord[]; addedCount: number; updatedCount: number; hasChanges: boolean } {
  if (!sheetRecords.length) {
    return { merged: appRecords, addedCount: 0, updatedCount: 0, hasChanges: false };
  }

  const byId = new Map<string, CommissionRecord>();
  const byFingerprint = new Map<string, CommissionRecord>();

  const buildFingerprint = (r: CommissionRecord) => {
    const dt = (r.dataVencimentoNF || '').substring(0, 7);
    const val = Math.round((r.valorComissao || 0) * 100);
    const club = cleanTextKey(r.clube || r.clienteNome);
    const ath = cleanTextKey(r.atleta);
    const parc = `${r.parcelaAtual || 1}/${r.totalParcelas || 1}`;
    const tipo = cleanTextKey(r.tipoContrato);
    return `${dt}|${val}|${club}|${ath}|${parc}|${tipo}`;
  };

  const result = appRecords.map((r) => ({ ...r }));
  result.forEach((r) => {
    byId.set(r.id, r);
    byFingerprint.set(buildFingerprint(r), r);
  });

  let addedCount = 0;
  let updatedCount = 0;

  for (const sRec of sheetRecords) {
    const existing = byId.get(sRec.id) || byFingerprint.get(buildFingerprint(sRec));

    if (existing) {
      // Check if Google Sheet row introduced meaningful updates
      const changed =
        existing.statusNF !== sRec.statusNF ||
        (sRec.numeroNF && existing.numeroNF !== sRec.numeroNF) ||
        existing.statusPagamento !== sRec.statusPagamento ||
        (sRec.pagoOuNao && existing.pagoOuNao !== sRec.pagoOuNao) ||
        (sRec.dataPagamento && existing.dataPagamento !== sRec.dataPagamento) ||
        Math.abs((existing.valorComissao || 0) - (sRec.valorComissao || 0)) > 0.01 ||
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
        existing.valorComissao = sRec.valorComissao;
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
      byId.set(sRec.id, sRec);
      byFingerprint.set(buildFingerprint(sRec), sRec);
      addedCount++;
    }
  }

  return {
    merged: result,
    addedCount,
    updatedCount,
    hasChanges: addedCount > 0 || updatedCount > 0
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
