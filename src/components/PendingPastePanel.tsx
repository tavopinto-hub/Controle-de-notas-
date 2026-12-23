import React, { useState, useMemo } from 'react';
import { Copy, Check, FileSpreadsheet, FileDown, Trash2, ChevronDown, ChevronUp, X, ExternalLink, Upload } from 'lucide-react';
import { CommissionRecord } from '../types';
import {
  GOOGLE_SHEETS_HEADERS,
  generateSheetsRows,
  copyRowsOnlyToClipboardForSheets,
  copyDataToClipboardForSheets,
  downloadGoogleSheetsXlsx,
  downloadGoogleSheetsCsv,
  formatCurrencyBr,
  formatDateBr
} from '../lib/exportUtils';

interface PendingPastePanelProps {
  records: CommissionRecord[];
  spreadsheetUrl?: string;
  onRemoveFromBatch: (id: string) => void;
  onClearBatch: () => void;
  onNotify?: (message: string, type?: 'success' | 'info' | 'error') => void;
  onSendBatchToSheets?: () => void;
  isSendingBatch?: boolean;
}

export const PendingPastePanel: React.FC<PendingPastePanelProps> = ({
  records,
  spreadsheetUrl,
  onRemoveFromBatch,
  onClearBatch,
  onNotify,
  onSendBatchToSheets,
  isSendingBatch = false
}) => {
  const [copiedMode, setCopiedMode] = useState<'rows' | 'headers' | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  const previewRows = useMemo(() => generateSheetsRows(records), [records]);
  const totalValue = useMemo(
    () => records.reduce((sum, r) => sum + (Number(r.valorComissao) || 0), 0),
    [records]
  );

  if (!records.length) return null;

  const getTimestampSlug = () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const handleCopyRows = async () => {
    const ok = await copyRowsOnlyToClipboardForSheets(records);
    if (ok) {
      setCopiedMode('rows');
      window.setTimeout(() => setCopiedMode(null), 2500);
      onNotify?.(
        `${records.length} linha(s) copiada(s). Clique na primeira célula vazia da coluna A na planilha mãe e cole.`,
        'success'
      );
    } else {
      onNotify?.('Não foi possível copiar automaticamente. Use o botão Baixar (.xlsx) ou CSV.', 'error');
    }
  };

  const handleCopyWithHeaders = async () => {
    const ok = await copyDataToClipboardForSheets(records);
    if (ok) {
      setCopiedMode('headers');
      window.setTimeout(() => setCopiedMode(null), 2500);
      onNotify?.(`${records.length} linha(s) copiada(s) com cabeçalho.`, 'success');
    } else {
      onNotify?.('Não foi possível copiar automaticamente. Tente baixar o arquivo.', 'error');
    }
  };

  const handleDownloadXlsx = () => {
    downloadGoogleSheetsXlsx(records, `Novos_Lancamentos_${getTimestampSlug()}_MMB.xlsx`, true);
    onNotify?.(`Planilha com ${records.length} lançamento(s) baixada (.xlsx).`, 'success');
  };

  const handleDownloadCsv = () => {
    downloadGoogleSheetsCsv(records, `Novos_Lancamentos_${getTimestampSlug()}_MMB.csv`);
    onNotify?.(`CSV com ${records.length} lançamento(s) baixado.`, 'success');
  };

  return (
    <section
      aria-label="Lote para colar na planilha mãe"
      className="bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden"
    >
      <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-sm font-semibold text-zinc-900">
              Lote pronto para colar na planilha mãe
            </h3>
            <span className="text-xs font-mono tabular-nums text-zinc-600 bg-zinc-100 px-2 py-0.5 rounded-md">
              {records.length} {records.length === 1 ? 'linha' : 'linhas'}
            </span>
            <span className="text-xs font-mono tabular-nums text-zinc-500">
              R$ {formatCurrencyBr(totalValue)}
            </span>
          </div>
          <p className="text-xs text-zinc-500 leading-relaxed">
            Somente o que você acabou de lançar ou alterar. Clique na primeira célula vazia da{' '}
            <strong className="font-medium text-zinc-700">coluna A</strong> na planilha mãe e cole (Ctrl+V / Cmd+V).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onSendBatchToSheets && (
            <button
              type="button"
              onClick={onSendBatchToSheets}
              disabled={isSendingBatch}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition disabled:opacity-50 cursor-pointer whitespace-nowrap"
              title="Envia somente estas linhas novas para a planilha Google (sem tocar no restante)"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {isSendingBatch
                  ? 'Enviando...'
                  : `Enviar só ${records.length === 1 ? 'esta linha' : `${records.length} linhas`}`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyRows}
            className={`inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap ${
              onSendBatchToSheets
                ? 'border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800'
                : 'bg-zinc-900 hover:bg-zinc-800 text-white'
            }`}
          >
            {copiedMode === 'rows' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedMode === 'rows' ? 'Copiado!' : `Copiar ${records.length === 1 ? 'linha' : `${records.length} linhas`}`}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadXlsx}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            title="Baixar planilha Excel contendo somente este lote"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-zinc-500" />
            <span>Baixar .xlsx</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            title="Baixar CSV contendo somente este lote"
          >
            <FileDown className="w-3.5 h-3.5 text-zinc-500" />
            <span>CSV</span>
          </button>

          {spreadsheetUrl && (
            <a
              href={spreadsheetUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1 h-9 px-2.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 text-xs font-medium transition whitespace-nowrap"
              title="Abrir planilha mãe no Google Sheets"
            >
              <span>Abrir</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>

      {/* Subtle footer bar with expand preview, copy-with-headers & clear batch */}
      <div className="px-4 sm:px-5 py-2.5 bg-zinc-50/80 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-zinc-600 hover:text-zinc-900 font-medium cursor-pointer"
          >
            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{isExpanded ? 'Ocultar prévia' : 'Ver linhas do lote'}</span>
          </button>

          <button
            type="button"
            onClick={handleCopyWithHeaders}
            className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
          >
            {copiedMode === 'headers' ? 'Copiado com cabeçalho!' : 'Copiar com cabeçalho'}
          </button>
        </div>

        <button
          type="button"
          onClick={onClearBatch}
          className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 font-medium cursor-pointer"
          title="Limpa apenas esta fila de colagem (os dados continuam salvos no app)"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Já colei, limpar lote</span>
        </button>
      </div>

      {/* Expandable preview table */}
      {isExpanded && (
        <div className="border-t border-zinc-100 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[880px]">
            <thead>
              <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 font-medium">
                {GOOGLE_SHEETS_HEADERS.slice(0, 7).map((header) => (
                  <th key={header} className="py-2 px-3 whitespace-nowrap">{header}</th>
                ))}
                <th className="py-2 px-3 whitespace-nowrap">Pagamento</th>
                <th className="py-2 px-3 whitespace-nowrap">Status</th>
                <th className="py-2 px-3 whitespace-nowrap">Agente</th>
                <th className="py-2 px-3 whitespace-nowrap">Inserido em</th>
                <th className="py-2 px-3 w-10 text-center" aria-label="Remover" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {previewRows.map((row, idx) => {
                const rec = records[idx];
                return (
                  <tr key={rec.id} className="hover:bg-zinc-50/70">
                    <td className="py-2 px-3 font-mono tabular-nums text-zinc-700 whitespace-nowrap">{row[0] || '-'}</td>
                    <td className="py-2 px-3 font-mono tabular-nums font-medium text-zinc-900 whitespace-nowrap">R$ {row[1]}</td>
                    <td className="py-2 px-3 text-zinc-800 max-w-[160px] truncate">{row[2]}</td>
                    <td className="py-2 px-3 text-zinc-700 max-w-[150px] truncate">{row[3]}</td>
                    <td className="py-2 px-3 text-zinc-500 max-w-[150px] truncate">{row[4]}</td>
                    <td className="py-2 px-3 text-zinc-600 whitespace-nowrap">{row[5]}</td>
                    <td className="py-2 px-3 font-mono tabular-nums text-zinc-600 whitespace-nowrap">{row[6]}</td>
                    <td className="py-2 px-3 text-zinc-600 whitespace-nowrap">{row[7]}</td>
                    <td className="py-2 px-3 text-zinc-600 whitespace-nowrap">{row[8]}</td>
                    <td className="py-2 px-3 text-zinc-600 max-w-[120px] truncate">{row[9] || '-'}</td>
                    <td className="py-2 px-3 font-mono tabular-nums text-zinc-500 whitespace-nowrap">
                      {rec.criadoEm ? formatDateBr(rec.criadoEm.slice(0, 10)) : '—'}
                    </td>
                    <td className="py-2 px-2 text-center">
                      <button
                        type="button"
                        onClick={() => onRemoveFromBatch(rec.id)}
                        className="p-1 text-zinc-400 hover:text-zinc-900 rounded cursor-pointer"
                        title="Remover apenas deste lote de colagem"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
