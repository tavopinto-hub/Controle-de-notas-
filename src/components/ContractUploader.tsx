import React, { useState, useRef } from 'react';
import {
  CheckCircle2, AlertCircle, Loader2, AlignLeft, Calculator,
  Upload, ChevronDown, ChevronUp, Sparkles, FileText, X, Plus, Trash2, RefreshCw
} from 'lucide-react';
import { ContractAnalysisResult, InstallmentInfo } from '../types';
import { PREDEFINED_AGENTES } from '../constants/captadores';
import { addMonthsPreservingDay } from '../utils/dateUtils';

interface ContractUploaderProps {
  onContractExtracted: (result: ContractAnalysisResult, filename: string) => Promise<void>;
  isProcessing: boolean;
  userEmail: string;
}

const MAX_PDF_SIZE_BYTES = 15 * 1024 * 1024;

function getTodayIso(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBrl(val: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);
}

export const ContractUploader: React.FC<ContractUploaderProps> = ({
  onContractExtracted,
  isProcessing
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(true);
  const [inputMode, setInputMode] = useState<'pdf' | 'texto'>('pdf');
  const [contractText, setContractText] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [clube, setClube] = useState<string>('');
  const [atleta, setAtleta] = useState<string>('');
  const [clienteNome, setClienteNome] = useState<string>('');
  const [clienteCnpjCpf, setClienteCnpjCpf] = useState<string>('');
  const [numeroContrato, setNumeroContrato] = useState<string>('');
  const [tipoContrato, setTipoContrato] = useState<string>('Intermediação / Renovação');
  const [servicoDescricao, setServicoDescricao] = useState<string>('');
  const [valorBaseContrato, setValorBaseContrato] = useState<number>(0);
  const [percentualComissao, setPercentualComissao] = useState<number>(0);
  const [observacoes, setObservacoes] = useState<string>('');
  const [moedaDetectada, setMoedaDetectada] = useState<string>('BRL');

  const [valorTotal, setValorTotal] = useState<number>(0);
  const [numParcelas, setNumParcelas] = useState<number>(1);
  const [dataContrato, setDataContrato] = useState<string>(() => getTodayIso());
  const [dataPrimeiraParcela, setDataPrimeiraParcela] = useState<string>(() => getTodayIso());
  const [selectedCaptadores, setSelectedCaptadores] = useState<string[]>([]);

  const [parcelas, setParcelas] = useState<InstallmentInfo[]>([
    { numeroParcela: 1, valorParcela: 0, dataVencimento: getTodayIso(), descricao: 'Parcela Única (1/1)' }
  ]);

  const [currentStep, setCurrentStep] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const buildEqualInstallments = (tot: number, numP: number, startDate: string): InstallmentInfo[] => {
    const validTot = Math.max(0, tot);
    const validNumP = Math.min(50, Math.max(1, Math.round(numP)));
    const safeStart = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : getTodayIso();

    const baseVal = Math.floor((validTot / validNumP) * 100) / 100;
    const diffCents = Math.round((validTot - baseVal * validNumP) * 100) / 100;

    const list: InstallmentInfo[] = [];
    for (let i = 1; i <= validNumP; i++) {
      const val = i === validNumP ? Math.round((baseVal + diffCents) * 100) / 100 : baseVal;
      const dueDate = addMonthsPreservingDay(safeStart, i - 1);
      list.push({
        numeroParcela: i,
        valorParcela: val,
        dataVencimento: dueDate,
        descricao: validNumP > 1 ? `${i}ª Parcela (${i}/${validNumP})` : 'Parcela Única (1/1)'
      });
    }
    return list;
  };

  const handleValorTotalChange = (newVal: number) => {
    setValorTotal(newVal);
    setParcelas(buildEqualInstallments(newVal, numParcelas, dataPrimeiraParcela));
  };

  const handleNumParcelasChange = (newNum: number) => {
    const valid = Math.min(50, Math.max(1, newNum));
    setNumParcelas(valid);
    setParcelas(buildEqualInstallments(valorTotal, valid, dataPrimeiraParcela));
  };

  const handleDataPrimeiraParcelaChange = (newDate: string) => {
    setDataPrimeiraParcela(newDate);
    if (!newDate || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return;
    // Shift dates monthly preserving individual installment amounts
    setParcelas((prev) =>
      prev.map((p, idx) => ({
        ...p,
        dataVencimento: addMonthsPreservingDay(newDate, idx)
      }))
    );
  };

  const handleUpdateInstallment = (index: number, field: keyof InstallmentInfo, val: any) => {
    setParcelas((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: val };

      if (field === 'valorParcela') {
        const newSum = Math.round(copy.reduce((acc, item) => acc + (Number(item.valorParcela) || 0), 0) * 100) / 100;
        setValorTotal(newSum);
      }
      if (field === 'dataVencimento' && index === 0 && typeof val === 'string') {
        setDataPrimeiraParcela(val);
      }
      return copy;
    });
  };

  const handleAddInstallmentRow = () => {
    setParcelas((prev) => {
      const nextNum = prev.length + 1;
      const last = prev[prev.length - 1];
      const nextDate = last?.dataVencimento
        ? addMonthsPreservingDay(last.dataVencimento, 1)
        : getTodayIso();
      const updated = [
        ...prev,
        {
          numeroParcela: nextNum,
          valorParcela: last?.valorParcela || 0,
          dataVencimento: nextDate,
          descricao: `${nextNum}ª Parcela (${nextNum}/${nextNum})`
        }
      ].map((p, idx, arr) => ({
        ...p,
        numeroParcela: idx + 1,
        descricao: p.descricao && !/\(\d+\/\d+\)$/.test(p.descricao)
          ? p.descricao
          : `${idx + 1}ª Parcela (${idx + 1}/${arr.length})`
      }));
      setNumParcelas(updated.length);
      const newSum = Math.round(updated.reduce((acc, item) => acc + (Number(item.valorParcela) || 0), 0) * 100) / 100;
      setValorTotal(newSum);
      return updated;
    });
  };

  const handleRemoveInstallmentRow = (index: number) => {
    if (parcelas.length <= 1) return;
    setParcelas((prev) => {
      const filtered = prev
        .filter((_, idx) => idx !== index)
        .map((p, idx, arr) => ({
          ...p,
          numeroParcela: idx + 1,
          descricao: p.descricao && !/\(\d+\/\d+\)$/.test(p.descricao)
            ? p.descricao
            : arr.length > 1
              ? `${idx + 1}ª Parcela (${idx + 1}/${arr.length})`
              : 'Parcela Única (1/1)'
        }));
      setNumParcelas(filtered.length);
      const newSum = Math.round(filtered.reduce((acc, item) => acc + (Number(item.valorParcela) || 0), 0) * 100) / 100;
      setValorTotal(newSum);
      if (filtered[0]?.dataVencimento) {
        setDataPrimeiraParcela(filtered[0].dataVencimento);
      }
      return filtered;
    });
  };

  const applyExtractedData = (data: any, mode: 'pdf' | 'texto', fileName?: string) => {
    const isPaymentOnly = Boolean(data.isPaymentOnly);

    // Only overwrite text metadata when extraction explicitly found it (crucial for payment-only snippets!)
    if (data.clube) setClube(data.clube);
    if (data.atleta) setAtleta(data.atleta);
    if (data.clienteNome) setClienteNome(data.clienteNome);
    if (data.clienteCnpjCpf) setClienteCnpjCpf(data.clienteCnpjCpf);
    if (data.numeroContrato) setNumeroContrato(data.numeroContrato);
    if (data.tipoContrato) setTipoContrato(data.tipoContrato);
    if (data.servicoDescricao) setServicoDescricao(data.servicoDescricao);
    if (data.dataContrato) setDataContrato(data.dataContrato);
    if (typeof data.valorBaseContrato === 'number' && data.valorBaseContrato > 0) {
      setValorBaseContrato(data.valorBaseContrato);
    }
    if (typeof data.percentualComissao === 'number' && data.percentualComissao > 0) {
      setPercentualComissao(data.percentualComissao);
    }
    if (data.observacoes) {
      setObservacoes(data.observacoes);
    }

    const currency = (data.moeda || 'BRL').toUpperCase();
    setMoedaDetectada(currency);
    if (currency !== 'BRL') {
      setWarningMsg(`Valores identificados em ${currency}. Converta para BRL antes de registrar na planilha, se necessário.`);
    } else {
      setWarningMsg(null);
    }

    const extractedParcelas: InstallmentInfo[] = Array.isArray(data.parcelas) ? data.parcelas : [];
    const extractedSum = extractedParcelas.length > 0
      ? Math.round(extractedParcelas.reduce((acc, p) => acc + (Number(p.valorParcela) || 0), 0) * 100) / 100
      : 0;
    const extractedTotal = extractedSum > 0 ? extractedSum : (Number(data.valorComissao) || 0);
    const extractedCount = extractedParcelas.length > 0
      ? extractedParcelas.length
      : Math.max(1, Number(data.numeroParcelas) || 1);
    const extractedFirstDate =
      extractedParcelas[0]?.dataVencimento ||
      data.dataVencimentoNF ||
      dataPrimeiraParcela ||
      getTodayIso();

    if (extractedTotal > 0 || extractedParcelas.length > 0) {
      setValorTotal(extractedTotal);
      setNumParcelas(extractedCount);
      setDataPrimeiraParcela(extractedFirstDate);

      if (extractedParcelas.length > 0) {
        setParcelas(
          extractedParcelas.map((p, idx) => ({
            numeroParcela: idx + 1,
            valorParcela: Number(p.valorParcela) || 0,
            dataVencimento: p.dataVencimento || addMonthsPreservingDay(extractedFirstDate, idx),
            descricao: p.descricao || (extractedParcelas.length > 1 ? `${idx + 1}ª Parcela (${idx + 1}/${extractedParcelas.length})` : 'Parcela Única (1/1)')
          }))
        );
      } else {
        setParcelas(buildEqualInstallments(extractedTotal, extractedCount, extractedFirstDate));
      }
    } else {
      setWarningMsg('Nenhum valor de comissão ou parcela foi identificado automaticamente. Confira o trecho enviado ou preencha abaixo manualmente.');
    }

    if (mode === 'pdf') {
      setSuccessMsg(
        `PDF "${fileName || 'arquivo.pdf'}" lido com sucesso (${extractedCount} parcela${extractedCount > 1 ? 's' : ''}). Confira os campos abaixo antes de registrar.`
      );
    } else if (isPaymentOnly) {
      const keptInfo = clube.trim() || atleta.trim()
        ? ' Clube e atleta já preenchidos foram mantidos.'
        : ' Preencha o clube e o atleta abaixo antes de registrar.';
      setSuccessMsg(
        `Pagamentos extraídos (${extractedCount} parcela${extractedCount > 1 ? 's' : ''} · ${formatBrl(extractedTotal)}).${keptInfo}`
      );
    } else {
      setSuccessMsg(
        `Dados extraídos do texto (${extractedCount} parcela${extractedCount > 1 ? 's' : ''} · ${formatBrl(extractedTotal)}). Revise antes de registrar.`
      );
    }
  };

  const parseApiResponse = async (res: Response, kind: 'pdf' | 'texto') => {
    const rawText = await res.text();
    let parsed: any = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok || !parsed?.success || !parsed?.data) {
      if (parsed?.error) throw new Error(parsed.error);
      if (res.status === 413) {
        throw new Error('O arquivo enviado é grande demais para o servidor. Reduza o PDF ou cole apenas a parte dos pagamentos.');
      }
      if (res.status === 504 || res.status === 408) {
        throw new Error('A leitura demorou mais que o esperado. Tente novamente ou cole apenas a cláusula de pagamentos.');
      }
      if (res.status >= 500) {
        throw new Error(`Serviço de leitura indisponível no momento (código ${res.status}). Tente novamente em instantes.`);
      }
      throw new Error(
        kind === 'pdf'
          ? `Não foi possível extrair os dados deste PDF (código ${res.status}).`
          : `Não foi possível extrair os dados deste texto (código ${res.status}).`
      );
    }
    return parsed;
  };

  const handleAnalyzeText = async (textToProcess: string = contractText) => {
    if (!textToProcess.trim()) {
      setErrorMsg('Cole o texto do contrato ou apenas a parte dos pagamentos antes de analisar.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setWarningMsg(null);
    setIsAiLoading(true);
    setCurrentStep(1);
    setStatusMessage('Analisando texto e identificando parcelas...');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);

    try {
      const response = await fetch('/api/contracts/analyze-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractText: textToProcess }),
        signal: controller.signal
      });
      const resData = await parseApiResponse(response, 'texto');
      applyExtractedData(resData.data, 'texto');
    } catch (err: any) {
      console.error(err);
      if (err?.name === 'AbortError') {
        setErrorMsg('A leitura do texto demorou demais. Tente novamente em instantes.');
      } else {
        setErrorMsg(err?.message || 'Erro ao analisar o texto. Tente novamente.');
      }
    } finally {
      clearTimeout(timer);
      setIsAiLoading(false);
      setCurrentStep(0);
    }
  };

  const handlePdfUpload = async (file: File) => {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      setErrorMsg('Formato inválido. Selecione um arquivo PDF (.pdf).');
      return;
    }
    if (file.size === 0) {
      setErrorMsg('O arquivo PDF selecionado está vazio.');
      return;
    }
    if (file.size > MAX_PDF_SIZE_BYTES) {
      setErrorMsg('O PDF excede o limite de 15 MB. Reduza o arquivo ou cole apenas a parte dos pagamentos na aba "Texto / Pagamentos".');
      return;
    }

    setSelectedFile(file);
    setErrorMsg(null);
    setSuccessMsg(null);
    setWarningMsg(null);
    setIsAiLoading(true);
    setCurrentStep(1);
    setStatusMessage(`Lendo "${file.name}" (incluindo tabelas e páginas digitalizadas)...`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);

    try {
      const formData = new FormData();
      formData.append('pdfFile', file);

      const res = await fetch('/api/contracts/analyze', {
        method: 'POST',
        body: formData,
        signal: controller.signal
      });
      const resData = await parseApiResponse(res, 'pdf');
      applyExtractedData(resData.data, 'pdf', resData.filename || file.name);
    } catch (err: any) {
      console.error(err);
      if (err?.name === 'AbortError') {
        setErrorMsg('A leitura do PDF demorou demais. Tente novamente ou cole a parte dos pagamentos na aba "Texto / Pagamentos".');
      } else {
        setErrorMsg(err?.message || 'Erro ao ler o arquivo PDF. Você também pode colar apenas a cláusula de pagamentos na aba "Texto / Pagamentos".');
      }
    } finally {
      clearTimeout(timer);
      setIsAiLoading(false);
      setCurrentStep(0);
    }
  };

  const handleClearForm = () => {
    setContractText('');
    setSelectedFile(null);
    setClube('');
    setAtleta('');
    setClienteNome('');
    setClienteCnpjCpf('');
    setNumeroContrato('');
    setTipoContrato('Intermediação / Renovação');
    setServicoDescricao('');
    setValorBaseContrato(0);
    setPercentualComissao(0);
    setObservacoes('');
    setMoedaDetectada('BRL');
    setValorTotal(0);
    setNumParcelas(1);
    const today = getTodayIso();
    setDataContrato(today);
    setDataPrimeiraParcela(today);
    setSelectedCaptadores([]);
    setParcelas([{ numeroParcela: 1, valorParcela: 0, dataVencimento: today, descricao: 'Parcela Única (1/1)' }]);
    setErrorMsg(null);
    setSuccessMsg(null);
    setWarningMsg(null);
  };

  const handleConfirmAndSave = async () => {
    if (!clube.trim()) {
      setErrorMsg('Informe o nome do clube ou cliente.');
      return;
    }
    const totalScheduleVal = Math.round(parcelas.reduce((acc, p) => acc + (Number(p.valorParcela) || 0), 0) * 100) / 100;
    const effectiveTotal = totalScheduleVal > 0 ? totalScheduleVal : valorTotal;
    if (effectiveTotal <= 0) {
      setErrorMsg('Informe um valor total de comissão válido.');
      return;
    }

    setErrorMsg(null);
    setCurrentStep(3);
    setStatusMessage('Registrando parcelas na planilha...');

    try {
      const normalizedParcelas = parcelas.map((p, idx) => ({
        numeroParcela: idx + 1,
        valorParcela: Number(p.valorParcela) || 0,
        dataVencimento: p.dataVencimento || addMonthsPreservingDay(dataPrimeiraParcela || getTodayIso(), idx),
        descricao: p.descricao || (parcelas.length > 1 ? `${idx + 1}ª Parcela (${idx + 1}/${parcelas.length})` : 'Parcela Única (1/1)')
      }));

      const result: ContractAnalysisResult = {
        numeroContrato: numeroContrato.trim() || `CT-${new Date().getFullYear()}/${Math.floor(100 + Math.random() * 900)}`,
        clienteNome: clienteNome.trim() || clube.trim(),
        clube: clube.trim(),
        atleta: atleta.trim() || '-',
        tipoContrato: tipoContrato.trim() || 'Intermediação Comercial',
        dataContrato: dataContrato || getTodayIso(),
        clienteCnpjCpf: clienteCnpjCpf.trim(),
        servicoDescricao: servicoDescricao.trim() || `Comissão Esportiva - ${clube.trim()}${atleta.trim() ? ` / ${atleta.trim()}` : ''}`,
        valorBaseContrato: valorBaseContrato > 0 ? valorBaseContrato : effectiveTotal * 10,
        percentualComissao: percentualComissao > 0 ? percentualComissao : 10,
        valorComissao: effectiveTotal,
        dataVencimentoNF: normalizedParcelas[0]?.dataVencimento || dataPrimeiraParcela,
        observacoes: observacoes.trim() || (normalizedParcelas.length > 1 ? `Cobrança dividida em ${normalizedParcelas.length}x parcelas.` : 'Pagamento único.'),
        captadores: selectedCaptadores,
        agentes: selectedCaptadores,
        eParcelado: normalizedParcelas.length > 1,
        numeroParcelas: normalizedParcelas.length,
        parcelas: normalizedParcelas
      };

      const sourceFilename = inputMode === 'pdf' && selectedFile ? selectedFile.name : 'Texto_Inserido.txt';
      await onContractExtracted(result, sourceFilename);

      setCurrentStep(4);
      setStatusMessage('Cobrança registrada com sucesso.');

      setTimeout(() => {
        setCurrentStep(0);
        setStatusMessage('');
      }, 3000);
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err?.message || 'Erro ao salvar os dados.');
      setCurrentStep(0);
    }
  };

  const handleLoadPaymentSample = () => {
    const sample = `Pagamento da comissão em 3 parcelas:
- 1ª parcela: R$ 20.000,00 com vencimento em 15/03/2026
- 2ª parcela: R$ 25.000,00 com vencimento em 15/04/2026
- 3ª parcela: R$ 25.000,00 com vencimento em 15/05/2026`;
    setInputMode('texto');
    setContractText(sample);
  };

  const totalSchedule = Math.round(parcelas.reduce((acc, p) => acc + (Number(p.valorParcela) || 0), 0) * 100) / 100;

  return (
    <div className="bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden">
      {/* Header Row */}
      <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-zinc-100">
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="flex items-center gap-3 text-left min-w-0 cursor-pointer"
        >
          <div className="w-9 h-9 rounded-lg bg-zinc-100 text-zinc-600 flex items-center justify-center flex-shrink-0">
            <Calculator className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-zinc-900">
              Novo contrato ou leitura de pagamentos
            </h2>
            <p className="text-xs text-zinc-500 truncate">
              Envie o PDF do contrato ou cole apenas o trecho das parcelas e vencimentos
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {isExpanded && (
            <div className="hidden sm:flex items-center p-0.5 bg-zinc-100 rounded-lg border border-zinc-200/80">
              <button
                type="button"
                onClick={() => setInputMode('pdf')}
                className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition cursor-pointer ${
                  inputMode === 'pdf' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setInputMode('texto')}
                className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition cursor-pointer ${
                  inputMode === 'texto' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <AlignLeft className="w-3.5 h-3.5" />
                <span>Texto / Pagamentos</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-500 flex items-center justify-center transition cursor-pointer"
            title={isExpanded ? 'Recolher painel' : 'Expandir painel'}
          >
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="p-5 space-y-6">
          {/* Mobile Mode Toggle */}
          <div className="flex sm:hidden items-center p-0.5 bg-zinc-100 rounded-lg border border-zinc-200/80 w-fit">
            <button
              type="button"
              onClick={() => setInputMode('pdf')}
              className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-md text-xs font-medium transition cursor-pointer ${
                inputMode === 'pdf' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setInputMode('texto')}
              className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-md text-xs font-medium transition cursor-pointer ${
                inputMode === 'texto' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500'
              }`}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              <span>Texto / Pagamentos</span>
            </button>
          </div>

          {/* Processing Status Banner */}
          {currentStep > 0 && (
            <div className="px-4 py-3 bg-zinc-50 border border-zinc-200 rounded-lg flex items-center gap-3 text-sm text-zinc-700">
              {currentStep === 4 ? (
                <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 flex-shrink-0" />
              ) : (
                <Loader2 className="w-4.5 h-4.5 animate-spin text-zinc-600 flex-shrink-0" />
              )}
              <span className="font-medium">{statusMessage}</span>
            </div>
          )}

          {/* Step 1: PDF or Payment-Text Input */}
          {inputMode === 'pdf' ? (
            <div className="space-y-3">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) handlePdfUpload(file);
                }}
                onClick={() => !isAiLoading && fileInputRef.current?.click()}
                className={`border border-dashed rounded-xl p-7 text-center transition ${
                  isAiLoading
                    ? 'border-zinc-200 bg-zinc-50 cursor-wait opacity-75'
                    : isDragging
                      ? 'border-zinc-900 bg-zinc-100/80 cursor-pointer'
                      : 'border-zinc-300 bg-zinc-50/60 hover:bg-zinc-50 hover:border-zinc-400 cursor-pointer'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePdfUpload(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                {isAiLoading ? (
                  <Loader2 className="w-6 h-6 text-zinc-600 mx-auto mb-2 animate-spin" />
                ) : (
                  <Upload className="w-6 h-6 text-zinc-400 mx-auto mb-2" />
                )}
                <p className="text-sm font-medium text-zinc-800">
                  {selectedFile
                    ? 'Solte outro PDF ou clique para substituir'
                    : 'Arraste um arquivo PDF ou clique para selecionar'}
                </p>
                <p className="text-xs text-zinc-500 mt-1">
                  Lê contratos completos e PDFs digitalizados (até 15 MB) — ou troque para &ldquo;Texto / Pagamentos&rdquo; para colar só as parcelas
                </p>
              </div>

              {selectedFile && (
                <div className="px-3.5 py-2.5 bg-zinc-50 border border-zinc-200 rounded-lg flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-zinc-500 flex-shrink-0" />
                    <span className="text-xs font-medium text-zinc-900 truncate">{selectedFile.name}</span>
                    <span className="text-[11px] text-zinc-500 font-mono tabular-nums flex-shrink-0">
                      {formatFileSize(selectedFile.size)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => handlePdfUpload(selectedFile)}
                      disabled={isAiLoading}
                      className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 disabled:opacity-40 cursor-pointer transition"
                      title="Ler PDF novamente"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Reler</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      disabled={isAiLoading}
                      className="w-7 h-7 rounded-md hover:bg-zinc-200/70 text-zinc-500 flex items-center justify-center cursor-pointer transition"
                      title="Remover arquivo"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-zinc-700">
                  Cole o contrato completo ou apenas a cláusula de pagamentos
                </label>
                <button
                  type="button"
                  onClick={handleLoadPaymentSample}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-900 transition cursor-pointer whitespace-nowrap"
                >
                  Inserir exemplo
                </button>
              </div>

              <textarea
                value={contractText}
                onChange={(e) => setContractText(e.target.value)}
                rows={4}
                placeholder="Ex: 3 parcelas: 1ª em 15/03/2026 de R$ 20.000,00; 2ª em 15/04/2026 de R$ 25.000,00; 3ª em 15/05/2026 de R$ 25.000,00 — ou cole o contrato inteiro..."
                className="w-full p-3 bg-zinc-50/70 border border-zinc-200 rounded-lg text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400 leading-relaxed resize-y transition"
              />

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="text-[11px] text-zinc-500">
                  Ao colar apenas as parcelas, o clube e o atleta já preenchidos abaixo são mantidos.
                </p>
                <button
                  type="button"
                  onClick={() => handleAnalyzeText(contractText)}
                  disabled={!contractText.trim() || isAiLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer shrink-0"
                >
                  {isAiLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>Ler texto e preencher parcelas</span>
                </button>
              </div>
            </div>
          )}

          {/* Inline Extraction Feedback */}
          {errorMsg && (
            <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {warningMsg && (
            <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{warningMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700 text-xs font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Divider */}
          <div className="border-t border-zinc-100" />

          {/* Step 2: Fields & Installment Schedule */}
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Clube / cliente
                </label>
                <input
                  type="text"
                  value={clube}
                  onChange={(e) => setClube(e.target.value)}
                  placeholder="Ex: CR Flamengo"
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Atleta
                </label>
                <input
                  type="text"
                  value={atleta}
                  onChange={(e) => setAtleta(e.target.value)}
                  placeholder="Ex: Nome do atleta"
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Valor total da comissão ({moedaDetectada})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={valorTotal || ''}
                  onChange={(e) => handleValorTotalChange(parseFloat(e.target.value) || 0)}
                  placeholder="0,00"
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm font-mono tabular-nums font-medium text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Quantidade de parcelas
                </label>
                <div className="flex gap-2 items-center">
                  <select
                    value={numParcelas <= 50 ? numParcelas : 50}
                    onChange={(e) => handleNumParcelasChange(parseInt(e.target.value, 10))}
                    className="flex-1 h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 focus:outline-none focus:border-zinc-400 cursor-pointer"
                  >
                    {Array.from({ length: 50 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? '1x (à vista)' : `${n}x parcelas`}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={numParcelas}
                    onChange={(e) => handleNumParcelasChange(parseInt(e.target.value, 10) || 1)}
                    className="w-16 h-9 px-2 bg-white border border-zinc-200 rounded-lg text-sm font-mono tabular-nums text-center text-zinc-900 focus:outline-none focus:border-zinc-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Vencimento da 1ª parcela
                </label>
                <input
                  type="date"
                  value={dataPrimeiraParcela}
                  onChange={(e) => handleDataPrimeiraParcelaChange(e.target.value)}
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm font-mono text-zinc-900 focus:outline-none focus:border-zinc-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Valor médio por parcela
                </label>
                <div className="h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-lg text-sm font-mono tabular-nums text-zinc-900 flex items-center justify-between">
                  <span className="text-zinc-500 text-xs">{numParcelas}x</span>
                  <span className="font-medium">
                    {formatBrl(Math.round((valorTotal / Math.max(1, numParcelas)) * 100) / 100)}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Tipo de contrato
                </label>
                <input
                  type="text"
                  value={tipoContrato}
                  onChange={(e) => setTipoContrato(e.target.value)}
                  placeholder="Ex: Renovação, Transferência"
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Data do contrato
                </label>
                <input
                  type="date"
                  value={dataContrato}
                  onChange={(e) => setDataContrato(e.target.value)}
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm font-mono text-zinc-900 focus:outline-none focus:border-zinc-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Nº do contrato (opcional)
                </label>
                <input
                  type="text"
                  value={numeroContrato}
                  onChange={(e) => setNumeroContrato(e.target.value)}
                  placeholder="Gerado automaticamente se vazio"
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>
            </div>

            {observacoes && (
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Condições identificadas / observações
                </label>
                <input
                  type="text"
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  className="w-full h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-zinc-700 focus:bg-white focus:outline-none focus:border-zinc-400 transition"
                />
              </div>
            )}

            {/* Agents Selector */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-medium text-zinc-600">
                  Agentes envolvidos
                </label>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  {selectedCaptadores.length} selecionado(s)
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PREDEFINED_AGENTES.map((cap) => {
                  const isSelected = selectedCaptadores.includes(cap);
                  return (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => {
                        setSelectedCaptadores((prev) =>
                          isSelected ? prev.filter((c) => c !== cap) : [...prev, cap]
                        );
                      }}
                      className={`px-2.5 h-7 rounded-lg text-xs font-medium border transition cursor-pointer ${
                        isSelected
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50 hover:text-zinc-900'
                      }`}
                    >
                      {cap}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Installment Preview Table */}
            <div>
              <div className="flex items-center justify-between mb-2 gap-2">
                <span className="text-xs font-medium text-zinc-700">
                  Cronograma de parcelas ({parcelas.length})
                </span>
                <button
                  type="button"
                  onClick={handleAddInstallmentRow}
                  className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-900 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar parcela</span>
                </button>
              </div>

              <div className="overflow-x-auto border border-zinc-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 font-medium">
                      <th className="py-2 px-3 w-20">Parcela</th>
                      <th className="py-2 px-3 w-36">Valor ({moedaDetectada})</th>
                      <th className="py-2 px-3 w-40">Vencimento</th>
                      <th className="py-2 px-3">Descrição</th>
                      <th className="py-2 px-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {parcelas.map((p, idx) => (
                      <tr key={idx} className="bg-white">
                        <td className="py-2 px-3 font-mono tabular-nums text-zinc-600 whitespace-nowrap">
                          {p.numeroParcela}/{parcelas.length}
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            step="0.01"
                            value={p.valorParcela || ''}
                            onChange={(e) => handleUpdateInstallment(idx, 'valorParcela', parseFloat(e.target.value) || 0)}
                            placeholder="0,00"
                            className="w-full h-8 px-2.5 bg-zinc-50 border border-zinc-200 rounded-md font-mono tabular-nums text-zinc-900 focus:bg-white focus:outline-none focus:border-zinc-400"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="date"
                            value={p.dataVencimento}
                            onChange={(e) => handleUpdateInstallment(idx, 'dataVencimento', e.target.value)}
                            className="w-full h-8 px-2.5 bg-zinc-50 border border-zinc-200 rounded-md font-mono text-zinc-900 focus:bg-white focus:outline-none focus:border-zinc-400"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="text"
                            value={p.descricao || ''}
                            onChange={(e) => handleUpdateInstallment(idx, 'descricao', e.target.value)}
                            className="w-full h-8 px-2.5 bg-zinc-50 border border-zinc-200 rounded-md text-zinc-700 focus:bg-white focus:outline-none focus:border-zinc-400"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveInstallmentRow(idx)}
                            disabled={parcelas.length <= 1}
                            className="w-7 h-7 rounded-md hover:bg-zinc-100 text-zinc-400 hover:text-rose-600 disabled:opacity-25 flex items-center justify-center transition cursor-pointer"
                            title="Remover parcela"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-zinc-100">
              <div className="flex items-center gap-4 text-xs text-zinc-500">
                <span>
                  Total: <span className="font-medium text-zinc-900 tabular-nums">{parcelas.length} parcela(s)</span>{' '}
                  <span className="font-mono tabular-nums font-semibold text-zinc-900">
                    {formatBrl(totalSchedule)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleClearForm}
                  className="text-zinc-400 hover:text-zinc-700 transition cursor-pointer"
                >
                  Limpar
                </button>
              </div>

              <button
                type="button"
                onClick={handleConfirmAndSave}
                disabled={isProcessing || currentStep > 0 || isAiLoading}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 h-10 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Registrar cobrança na planilha</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
