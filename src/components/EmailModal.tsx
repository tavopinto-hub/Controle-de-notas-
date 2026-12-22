import React, { useState } from 'react';
import { X, Mail, Send, CheckCircle2, Download, AlertCircle, Clock, ExternalLink } from 'lucide-react';
import { EmailSettings, CommissionRecord } from '../types';
import { exportToExcel, formatCurrency } from '../utils/excel';

interface EmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  emailSettings: EmailSettings;
  onUpdateSettings: (newSettings: EmailSettings) => void;
  records: CommissionRecord[];
}

export const EmailModal: React.FC<EmailModalProps> = ({
  isOpen,
  onClose,
  emailSettings,
  onUpdateSettings,
  records
}) => {
  const [senderInput, setSenderInput] = useState(
    emailSettings.senderEmail || 'tavopinto@gmail.com'
  );
  const [recipientsInput, setRecipientsInput] = useState(
    emailSettings.recipientEmails || 'tavopinto@gmail.com, marcio@marciobittencourt.com.br, gustavo@marciobittencourt.com.br'
  );
  const [smtpPass, setSmtpPass] = useState<string>(() => {
    return localStorage.getItem('app_smtp_pass_v1') || '';
  });

  const [enableMonthlyCron, setEnableMonthlyCron] = useState(
    emailSettings.enableMonthlyCron ?? true
  );
  const [autoSend, setAutoSend] = useState(emailSettings.autoSendOnUpload);
  const [notifyDue, setNotifyDue] = useState(emailSettings.notifyOnDueDates);
  const [isSending, setIsSending] = useState(false);
  const [testMonth, setTestMonth] = useState<number>(8);
  const [testYear, setTestYear] = useState<number>(2026);
  const [isSendingMonthly, setIsSendingMonthly] = useState(false);
  const [sendSuccessMsg, setSendSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const cleanPass = (pass: string) => pass.replace(/[\s"'-]/g, '').trim();

  const handleSaveSettings = async () => {
    const cleanedPassword = cleanPass(smtpPass);
    if (cleanedPassword) {
      localStorage.setItem('app_smtp_pass_v1', cleanedPassword);
    } else {
      localStorage.removeItem('app_smtp_pass_v1');
    }

    try {
      await fetch('/api/email/save-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderEmail: senderInput,
          recipientEmails: recipientsInput,
          smtpUser: senderInput,
          smtpPass: cleanedPassword,
          enableMonthlyCron,
          records
        })
      });
    } catch (e) {
      console.warn('Could not sync email settings to server:', e);
    }

    onUpdateSettings({
      ...emailSettings,
      userEmail: recipientsInput,
      senderEmail: senderInput,
      recipientEmails: recipientsInput,
      enableMonthlyCron,
      autoSendOnUpload: autoSend,
      notifyOnDueDates: notifyDue
    });
    setSendSuccessMsg('Configurações de e-mail salvas.');
    setTimeout(() => setSendSuccessMsg(null), 3000);
  };

  const handleTestSmtpConnection = async () => {
    setIsSending(true);
    setErrorMsg(null);
    setSendSuccessMsg(null);
    const cleanedPassword = cleanPass(smtpPass);
    try {
      const res = await fetch('/api/email/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderEmail: senderInput,
          smtpUser: senderInput,
          smtpPass: cleanedPassword
        })
      });
      const data = await res.json();
      if (data.success) {
        setSendSuccessMsg(data.message);
      } else {
        setErrorMsg(data.message);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Erro ao testar conexão com o Gmail.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSendMonthlyReportNow = async (targetMonthOverride?: number) => {
    setIsSendingMonthly(true);
    setErrorMsg(null);
    setSendSuccessMsg(null);

    const targetMonth = targetMonthOverride !== undefined ? targetMonthOverride : testMonth;
    const cleanedPassword = cleanPass(smtpPass);

    try {
      const response = await fetch('/api/send-monthly-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderEmail: senderInput,
          recipientEmails: recipientsInput,
          records,
          month: targetMonth,
          year: testYear,
          smtpUser: senderInput,
          smtpPass: cleanedPassword
        })
      });

      if (!response.ok) {
        throw new Error('Falha no envio do relatório mensal.');
      }

      const resData = await response.json();
      if (resData.realEmailSent) {
        setSendSuccessMsg(
          `E-mail enviado via Gmail para ${recipientsInput} (${resData.itemCount} NFs · ${resData.formattedTotal}).`
        );
      } else {
        setErrorMsg(resData.message);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Erro ao enviar relatório mensal.');
    } finally {
      setIsSendingMonthly(false);
    }
  };

  const handleOpenGmailClient = () => {
    const targetMonthStr = testMonth.toString().padStart(2, '0');
    const monthRecords = records.filter(rec => {
      const d = rec.dataVencimentoNF || rec.dataContrato;
      if (!d) return false;
      if (d.includes('-')) {
        const parts = d.split('-');
        return parts[1] === targetMonthStr && parts[0] === testYear.toString();
      }
      if (d.includes('/')) {
        const parts = d.split('/');
        return parts[1] === targetMonthStr && parts[2] === testYear.toString();
      }
      return false;
    });

    const total = monthRecords.reduce((acc, r) => acc + (r.valorComissao || 0), 0);
    const formattedTotal = formatCurrency(total);

    const subject = `[MBS] Relatório de Notas Fiscais a Emitir — 01/${targetMonthStr}/${testYear}`;
    let body = `Olá!\n\nSegue o relatório consolidado das Notas Fiscais a emitir referente ao mês de 01/${targetMonthStr}/${testYear}:\n\n`;
    body += `• Total de NFs a Emitir: ${monthRecords.length}\n`;
    body += `• Valor Total em Comissões: ${formattedTotal}\n\n`;
    body += `Detalhamento dos Contratos:\n`;
    monthRecords.forEach((r, idx) => {
      body += `${idx + 1}. ${r.clube || r.clienteNome} | Atleta: ${r.atleta || '-'} | Parcela: ${r.parcelaAtual || 1}/${r.totalParcelas || 1} | Valor: ${formatCurrency(r.valorComissao)} | Vencimento NF: ${r.dataVencimentoNF || 'Pendente'}\n`;
    });
    body += `\nAtenciosamente,\nMárcio Bittencourt Sports`;

    exportToExcel(monthRecords, `Relatorio_NFs_01_${targetMonthStr}_${testYear}`);

    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientsInput)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.open(gmailUrl, '_blank');

    setSendSuccessMsg(`Excel baixado e rascunho aberto no Gmail para ${recipientsInput}.`);
  };

  const handleSendEmailNow = async () => {
    setIsSending(true);
    setErrorMsg(null);
    setSendSuccessMsg(null);

    try {
      const response = await fetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userEmail: recipientsInput,
          senderEmail: senderInput,
          smtpUser: senderInput,
          smtpPass: cleanPass(smtpPass),
          subject: 'Planilha de Controle de Comissões e NFs Atualizada',
          records,
          messageText: 'Olá! Segue em anexo a planilha atualizada de controle de notas fiscais e comissões.'
        })
      });

      if (!response.ok) {
        throw new Error('Falha no envio de e-mail pelo servidor.');
      }

      const resData = await response.json();
      setSendSuccessMsg(resData.message || `Planilha enviada para ${recipientsInput}.`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Erro ao disparar e-mail.');
    } finally {
      setIsSending(false);
    }
  };

  const totalComissao = records.reduce((acc, r) => acc + (r.valorComissao || 0), 0);
  const pendentesCount = records.filter(r => r.statusNF === 'Pendente' || r.statusNF === 'Não emitida').length;

  const inputClass =
    'w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-xs font-mono text-zinc-900 focus:outline-none focus:border-zinc-400 transition';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/40 backdrop-blur-[2px]">
      <div className="bg-white max-w-lg w-full border border-zinc-200 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-zinc-100">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">E-mail e relatórios</h3>
            <p className="text-xs text-zinc-500 mt-0.5">Configure destinatários e envios mensais</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-5 overflow-y-auto text-sm text-zinc-900">
          {/* Sender */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-zinc-600">Remetente</label>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setSenderInput('tavopinto@gmail.com');
                    if (!recipientsInput.includes('tavopinto@gmail.com')) {
                      setRecipientsInput('tavopinto@gmail.com, ' + recipientsInput);
                    }
                  }}
                  className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
                >
                  Gmail
                </button>
                <span className="text-zinc-300">·</span>
                <button
                  type="button"
                  onClick={() => setSenderInput('gustavo@marciobittencourt.com.br')}
                  className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
                >
                  MMB Sports
                </button>
              </div>
            </div>
            <input
              type="email"
              value={senderInput}
              onChange={(e) => setSenderInput(e.target.value)}
              placeholder="tavopinto@gmail.com"
              className={inputClass}
            />
          </div>

          {/* Recipients */}
          <div>
            <label className="block text-xs font-medium text-zinc-600 mb-1.5">
              Destinatários (separados por vírgula)
            </label>
            <input
              type="text"
              value={recipientsInput}
              onChange={(e) => setRecipientsInput(e.target.value)}
              placeholder="email1@empresa.com, email2@empresa.com"
              className={inputClass}
            />
          </div>

          {/* Gmail App Password */}
          <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-900">Senha de app do Gmail</span>
              <a
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-900"
              >
                <span>Criar senha</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Cole a senha de 16 caracteres gerada em myaccount.google.com/apppasswords para envio via {senderInput}.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={smtpPass}
                onChange={(e) => setSmtpPass(e.target.value)}
                placeholder="abcd efgh ijkl mnop"
                className={`${inputClass} flex-1`}
              />
              <button
                type="button"
                onClick={handleTestSmtpConnection}
                disabled={isSending}
                className="px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                Testar
              </button>
            </div>
          </div>

          {/* Monthly Report */}
          <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-900">Relatório mensal (dia 1º)</span>
              <span className="text-[11px] font-mono text-zinc-400">08:00</span>
            </div>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={enableMonthlyCron}
                onChange={(e) => setEnableMonthlyCron(e.target.checked)}
                className="w-4 h-4 accent-zinc-900 rounded cursor-pointer"
              />
              <span className="text-xs text-zinc-700">Ativar disparo automático no dia 1º</span>
            </label>

            <div className="flex items-center gap-2 pt-1">
              <select
                value={testMonth}
                onChange={(e) => setTestMonth(Number(e.target.value))}
                className="flex-1 h-8 px-2.5 bg-white border border-zinc-200 rounded-lg text-xs text-zinc-800 cursor-pointer"
              >
                <option value={1}>Janeiro</option>
                <option value={2}>Fevereiro</option>
                <option value={3}>Março</option>
                <option value={4}>Abril</option>
                <option value={5}>Maio</option>
                <option value={6}>Junho</option>
                <option value={7}>Julho</option>
                <option value={8}>Agosto</option>
                <option value={9}>Setembro</option>
                <option value={10}>Outubro</option>
                <option value={11}>Novembro</option>
                <option value={12}>Dezembro</option>
              </select>

              <select
                value={testYear}
                onChange={(e) => setTestYear(Number(e.target.value))}
                className="w-20 h-8 px-2 bg-white border border-zinc-200 rounded-lg text-xs font-mono text-zinc-800 cursor-pointer"
              >
                <option value={2026}>2026</option>
                <option value={2025}>2025</option>
              </select>

              <button
                type="button"
                onClick={() => handleSendMonthlyReportNow()}
                disabled={isSendingMonthly}
                className="px-3 h-8 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                Enviar mês {String(testMonth).padStart(2, '0')}
              </button>
            </div>

            <button
              type="button"
              onClick={handleOpenGmailClient}
              className="w-full h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5 text-zinc-500" />
              <span>Abrir rascunho no Gmail e baixar Excel</span>
            </button>
          </div>

          {/* Toggles */}
          <div className="space-y-2.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSend}
                onChange={(e) => setAutoSend(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-zinc-900 rounded cursor-pointer"
              />
              <span className="text-xs text-zinc-600">
                <strong className="font-medium text-zinc-900 block">Envio automático ao ler contrato</strong>
                Notifica por e-mail a cada novo contrato incluído.
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyDue}
                onChange={(e) => setNotifyDue(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-zinc-900 rounded cursor-pointer"
              />
              <span className="text-xs text-zinc-600">
                <strong className="font-medium text-zinc-900 block">Lembretes de vencimento</strong>
                Alerta sobre notas próximas ou pendentes de emissão.
              </span>
            </label>
          </div>

          {/* Summary */}
          <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-zinc-600 space-y-1">
            <div className="flex justify-between">
              <span>Total cadastrado ({records.length} itens)</span>
              <span className="font-mono tabular-nums font-semibold text-zinc-900">{formatCurrency(totalComissao)}</span>
            </div>
            <div className="flex justify-between">
              <span>Notas pendentes de emissão</span>
              <span className="font-mono tabular-nums font-medium text-amber-700">{pendentesCount}</span>
            </div>
          </div>

          {sendSuccessMsg && (
            <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span>{sendSuccessMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-100 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => exportToExcel(records)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Baixar Excel</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveSettings}
              className="px-3.5 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
            >
              Salvar
            </button>

            <button
              type="button"
              onClick={handleSendEmailNow}
              disabled={isSending}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
            >
              {isSending ? (
                <>
                  <Clock className="w-3.5 h-3.5 animate-spin" />
                  <span>Enviando...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>Enviar agora</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
