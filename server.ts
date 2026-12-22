import express from "express";
import path from "path";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";
import { createServer as createViteServer } from "vite";
import * as XLSX from "xlsx";
import { google } from "googleapis";
import nodemailer from "nodemailer";
import cron from "node-cron";
// Lazy CJS/ESM-safe PDF text extraction (avoids createRequire(import.meta.url) crash in dist/server.cjs
// and avoids pdf-parse@1.1.1's ./test/data/05-versions-space.pdf self-test bug)
async function extractPdfTextSafe(buffer: Buffer): Promise<string> {
  try {
    const mod: any = await import("pdf-parse/lib/pdf-parse.js");
    const parseFunc = typeof mod === "function" ? mod : (mod?.default || mod?.PDFParse);
    if (typeof parseFunc === "function") {
      const pdfData = await parseFunc(buffer);
      return pdfData?.text ? String(pdfData.text).trim() : "";
    }
  } catch (err: any) {
    console.warn("[PDF ANALYZE] pdf-parse aviso (seguindo com leitura visual multimodal):", err?.message || err);
  }
  return "";
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 } // 15MB limit
});

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '20mb' }));

// Shared Gemini client (server-side only, with telemetry header)
let sharedGeminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("⚠️ GEMINI_API_KEY não definida no ambiente.");
    return null;
  }
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedGeminiClient;
}

// Health check endpoint
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", geminiAvailable: !!process.env.GEMINI_API_KEY });
});

// Helper: Get Sheets API instance with provided access token
function getSheetsClient(accessToken?: string) {
  if (!accessToken) return null;
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  return google.sheets({ version: "v4", auth });
}

// Helper to format a local Date object to YYYY-MM-DD without timezone drift
function formatLocalIsoDate(dt: Date): string {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// Helper to add months to YYYY-MM-DD preserving anchor day (e.g. Jan 31 + 1m -> Feb 28)
function addMonthsPreservingDayServer(isoDate: string, monthsToAdd: number): string {
  const match = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const totalMonths = (year * 12) + (month - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const lastDayOfMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, lastDayOfMonth);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

// Helper to normalize any date string into standard ISO YYYY-MM-DD
function normalizeToIsoDate(dateStr: any): string {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const trimmed = dateStr.trim();
  if (!trimmed || trimmed === '-' || /^(n\/a|null|undefined|não informado|nao informado)$/i.test(trimmed)) return '';

  // YYYY-MM-DD (or ISO timestamp prefix)
  const isoPrefix = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoPrefix) return `${isoPrefix[1]}-${isoPrefix[2]}-${isoPrefix[3]}`;

  // DD/MM/YYYY or DD/MM/YY
  const brMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (brMatch) {
    const d = brMatch[1].padStart(2, '0');
    const m = brMatch[2].padStart(2, '0');
    const y = brMatch[3].length === 2 ? `20${brMatch[3]}` : brMatch[3];
    return `${y}-${m}-${d}`;
  }

  // YYYY/MM/DD
  const isoSlashMatch = trimmed.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (isoSlashMatch) {
    const y = isoSlashMatch[1];
    const m = isoSlashMatch[2].padStart(2, '0');
    const d = isoSlashMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // DD-MM-YYYY or DD.MM.YYYY
  const brSepMatch = trimmed.match(/^(\d{1,2})[\-\.](\d{1,2})[\-\.](\d{2}|\d{4})$/);
  if (brSepMatch) {
    const d = brSepMatch[1].padStart(2, '0');
    const m = brSepMatch[2].padStart(2, '0');
    const y = brSepMatch[3].length === 2 ? `20${brSepMatch[3]}` : brSepMatch[3];
    return `${y}-${m}-${d}`;
  }

  // PT-BR written dates: "20 de Janeiro de 2026", "5 mar 2026", "15/fev/2026"
  const monthsMap: Record<string, string> = {
    jan: '01', janeiro: '01',
    fev: '02', fevereiro: '02',
    mar: '03', marco: '03', 'março': '03',
    abr: '04', abril: '04',
    mai: '05', maio: '05',
    jun: '06', junho: '06',
    jul: '07', julho: '07',
    ago: '08', agosto: '08',
    set: '09', setembro: '09',
    out: '10', outubro: '10',
    nov: '11', novembro: '11',
    dez: '12', dezembro: '12'
  };

  const textMatch = trimmed.match(/(\d{1,2})\s*(?:de\s+|\/|\-)?\s*([a-zçáéíóú]+)\s*(?:de\s+|\/|\-)?\s*(\d{2}|\d{4})/i);
  if (textMatch) {
    const day = textMatch[1].padStart(2, '0');
    const monthText = textMatch[2].toLowerCase().replace(/\.$/, '');
    const rawYear = textMatch[3];
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    const monthNum = monthsMap[monthText];
    if (monthNum) {
      return `${year}-${monthNum}-${day}`;
    }
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return formatLocalIsoDate(parsed);
  }

  return '';
}

// Handles PT-BR ("1.500,50", "4.400", "88.888,89") and standard decimal ("150000.00") safely
function parseMoneyValue(str: any): number {
  if (typeof str === 'number') return Number.isFinite(str) ? str : 0;
  if (!str) return 0;
  let cleaned = String(str)
    .replace(/R\$\s*/gi, '')
    .replace(/\b(BRL|USD|EUR|GBP|US\$|€|\$)\b/gi, '')
    .replace(/[€$]/g, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned) return 0;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal separator
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // e.g. "4400,50" or "1,500"
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = cleaned.replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    // e.g. "150000.00" (decimal) vs "4.400" / "1.500.000" (thousands)
    const parts = cleaned.split('.');
    if (parts.length === 2 && parts[1].length <= 2) {
      // keep dot as decimal separator
    } else {
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function cleanOptionalText(val: any): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || trimmed === '-' || /^(n\/a|null|undefined|não informado|nao informado|desconhecido|geral)$/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

// Unified JSON Schema for Gemini Interactions API (lowercase types)
const CONTRACT_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    isPaymentOnly: {
      type: "boolean",
      description: "true se o texto contiver apenas cláusula/lista/tabela de pagamentos e parcelas, sem cabeçalho completo do contrato (sem clube/atleta explícitos)."
    },
    numeroContrato: { type: "string", description: "Número/código do contrato se constar explicitamente; caso contrário string vazia." },
    clienteNome: { type: "string", description: "Razão social ou nome do pagador/contratante se constar explicitamente; caso contrário string vazia." },
    clube: { type: "string", description: "Nome oficial do clube de futebol se constar explicitamente (sem nome de atleta); caso contrário string vazia." },
    atleta: { type: "string", description: "Nome do atleta/jogador se constar explicitamente (sem nome de clube); caso contrário string vazia." },
    tipoContrato: { type: "string", description: "Tipo do contrato (ex: Intermediação de Transferência, Renovação Contratual, Representação Esportiva, Direitos de Imagem); caso não conste, string vazia." },
    dataContrato: { type: "string", description: "Data de assinatura/celebração do contrato no formato YYYY-MM-DD; se não constar, string vazia." },
    clienteCnpjCpf: { type: "string", description: "CNPJ ou CPF do contratante pagador se constar; caso contrário string vazia." },
    servicoDescricao: { type: "string", description: "Descrição concisa do serviço/objeto; se não constar, string vazia." },
    moeda: { type: "string", description: "Código da moeda dos valores (BRL, EUR, USD, GBP). Padrão BRL." },
    valorBaseContrato: { type: "number", description: "Valor global do contrato de trabalho/transferência (0 se não constar)." },
    percentualComissao: { type: "number", description: "Percentual de comissão acordado (0 se não constar)." },
    valorComissao: { type: "number", description: "SOMA TOTAL da comissão devida (soma de todas as parcelas). Jamais apenas 1 parcela." },
    dataVencimentoNF: { type: "string", description: "Data de vencimento da 1ª parcela / 1ª NF no formato YYYY-MM-DD; se não constar, string vazia." },
    eParcelado: { type: "boolean", description: "true se houver 2 ou mais parcelas." },
    numeroParcelas: { type: "integer", description: "Quantidade total de parcelas (mínimo 1)." },
    parcelas: {
      type: "array",
      description: "Lista COMPLETA de todas as parcelas com número, valor exato, data de vencimento (YYYY-MM-DD) e descrição.",
      items: {
        type: "object",
        properties: {
          numeroParcela: { type: "integer" },
          valorParcela: { type: "number" },
          dataVencimento: { type: "string" },
          descricao: { type: "string" }
        },
        required: ["numeroParcela", "valorParcela", "dataVencimento"]
      }
    },
    observacoes: { type: "string", description: "Resumo objetivo das condições de pagamento, datas, gatilhos (ex: assinatura, metas, parcelas) e moeda se não for BRL." }
  },
  required: ["valorComissao", "eParcelado", "numeroParcelas", "parcelas"]
};

const CONTRACT_SYSTEM_INSTRUCTION = `Você é um analista especialista em auditoria e leitura de contratos de futebol e intermediação esportiva da Márcio Bittencourt Sports (MMB Sports).
Sua tarefa é extrair com precisão absoluta os dados financeiros, clube, atleta e cronograma de parcelas a partir de PDFs completos OU de trechos curtos colados apenas com a cláusula de pagamento.

REGRAS CRÍTICAS:
1. NUNCA invente nomes, datas, CNPJs ou valores. Se o texto for apenas a cláusula/tabela de pagamentos e não mencionar clube, atleta, contratante, tipo ou data do contrato, retorne string vazia "" nesses campos e marque "isPaymentOnly": true.
2. Separe rigorosamente "clube" e "atleta". Nunca coloque o nome do atleta dentro de "clube" nem o nome do clube dentro de "atleta".
3. "valorComissao" DEVE ser a SOMA TOTAL de todas as parcelas da comissão da MMB Sports. Se o texto disser "3 parcelas de R$ 50.000,00", "valorComissao" = 150000. Se as parcelas tiverem valores diferentes (ex: 20.000 + 25.000 + 25.000), "valorComissao" = 70000. JAMAIS coloque o valor do salário/transferência total no lugar da comissão.
4. Extraia TODAS as parcelas existentes em "parcelas", preservando exatamente o valor e a data de vencimento (YYYY-MM-DD) de cada uma.
   - Se o texto informar parcelas iguais e periodicidade (ex: "4 parcelas mensais e sucessivas de R$ 30.000,00 com 1º vencimento em 10/04/2026"), gere todas as 4 parcelas no array com suas datas mensais (2026-04-10, 2026-05-10, 2026-06-10, 2026-07-10).
   - Respeite periodicidades bimestrais, trimestrais, semestrais, anuais ou datas avulsas/irregulares quando constarem no texto.
   - Se houver datas por extenso em português (ex: "15 de março de 2026"), converta para YYYY-MM-DD ("2026-03-15").
   - Se houver "entrada" / "ato" / "assinatura" + parcelas restantes, inclua a entrada como parcela 1 (com a data correspondente, se informada) e as demais em sequência.
5. "dataVencimentoNF" deve ser exatamente igual à "dataVencimento" da 1ª parcela (se houver).
6. Se os valores estiverem em moeda estrangeira (EUR, USD, GBP), informe o código em "moeda", mantenha os números originais e mencione claramente em "observacoes" que o contrato está nessa moeda (não invente câmbio).
7. Responda APENAS com JSON válido seguindo exatamente o schema solicitado.`;

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

async function callGeminiContractExtraction(
  ai: GoogleGenAI,
  input: string | Array<{ type: string; text?: string; mime_type?: string; data?: string }>,
  thinkingLevel: "minimal" | "low" | "medium" = "low"
): Promise<any> {
  const maxAttempts = 2;
  let lastErr: any = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: input as any,
        system_instruction: CONTRACT_SYSTEM_INSTRUCTION,
        generation_config: {
          thinking_level: thinkingLevel
        },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: CONTRACT_RESPONSE_SCHEMA
        },
        store: false
      });

      const rawOutput = interaction.output_text;
      if (!rawOutput || !rawOutput.trim()) {
        throw new Error("A IA retornou uma resposta vazia.");
      }

      const cleaned = stripJsonFences(rawOutput);
      return JSON.parse(cleaned);
    } catch (err: any) {
      lastErr = err;
      const status = err?.status || err?.statusCode || err?.code;
      const msg = String(err?.message || '');
      const isTransient = status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || /timeout|rate|overloaded|unavailable/i.test(msg);
      console.error(`[Gemini Extraction Attempt ${attempt}/${maxAttempts} Failed] status=${status ?? 'n/a'} msg=${msg}`, err?.error || '');
      if (attempt < maxAttempts && isTransient) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error("Falha ao consultar a IA para leitura do contrato.");
}

function getFriendlyGeminiError(err: any): { status: number; message: string } {
  const status = err?.status || err?.statusCode;
  const msg = String(err?.message || '');
  if (status === 429 || /quota|rate/i.test(msg)) {
    return { status: 429, message: "Limite temporário de leituras atingido. Aguarde alguns segundos e tente novamente." };
  }
  if (status === 401 || status === 403 || /api[_\s]?key/i.test(msg)) {
    return { status: 503, message: "Serviço de leitura temporariamente indisponível por configuração da chave no servidor." };
  }
  if (/json/i.test(msg)) {
    return { status: 502, message: "Não foi possível estruturar os dados lidos. Tente enviar um recorte mais claro do contrato ou das parcelas." };
  }
  return { status: 502, message: `Não foi possível analisar o conteúdo agora: ${msg || 'tente novamente em instantes.'}` };
}

function normalizeContractExtraction(raw: any): any {
  const data: any = { ...(raw || {}) };

  const clube = cleanOptionalText(data.clube);
  const atleta = cleanOptionalText(data.atleta);
  const clienteNome = cleanOptionalText(data.clienteNome) || clube;
  const tipoContrato = cleanOptionalText(data.tipoContrato);
  const numeroContrato = cleanOptionalText(data.numeroContrato);
  const clienteCnpjCpf = cleanOptionalText(data.clienteCnpjCpf);
  const servicoDescricao = cleanOptionalText(data.servicoDescricao);
  const observacoes = cleanOptionalText(data.observacoes);
  const moeda = (cleanOptionalText(data.moeda) || 'BRL').toUpperCase();

  const dataContrato = normalizeToIsoDate(data.dataContrato);
  let dataVencimentoNF = normalizeToIsoDate(data.dataVencimentoNF);

  let valorComissao = Math.round(parseMoneyValue(data.valorComissao) * 100) / 100;
  const valorBaseContrato = Math.round(parseMoneyValue(data.valorBaseContrato) * 100) / 100;
  const percentualComissao = parseMoneyValue(data.percentualComissao);

  // Normalize extracted parcelas array without discarding exact dates/amounts
  const rawParcelas = Array.isArray(data.parcelas) ? data.parcelas : [];
  let parcelas: Array<{ numeroParcela: number; valorParcela: number; dataVencimento: string; descricao: string }> = rawParcelas
    .map((p: any, idx: number) => ({
      numeroParcela: Number.isInteger(Number(p?.numeroParcela)) && Number(p.numeroParcela) > 0 ? Number(p.numeroParcela) : idx + 1,
      valorParcela: Math.round(parseMoneyValue(p?.valorParcela) * 100) / 100,
      dataVencimento: normalizeToIsoDate(p?.dataVencimento),
      descricao: cleanOptionalText(p?.descricao)
    }))
    .filter((p: any) => p.valorParcela > 0 || p.dataVencimento);

  // Sort by numeroParcela and re-index sequentially if needed
  parcelas.sort((a, b) => a.numeroParcela - b.numeroParcela);

  const declaredCount = Number.isInteger(Number(data.numeroParcelas)) && Number(data.numeroParcelas) > 0
    ? Math.min(Number(data.numeroParcelas), 120)
    : 1;

  // Fill missing due dates relative to previous valid date (or dataVencimentoNF) using safe month math
  const anchorDate =
    parcelas.find((p) => p.dataVencimento)?.dataVencimento ||
    dataVencimentoNF ||
    '';

  if (parcelas.length > 0) {
    let lastValidDate = anchorDate;
    let lastValidIdx = parcelas.findIndex((p) => p.dataVencimento === anchorDate);
    if (lastValidIdx < 0) lastValidIdx = 0;

    parcelas = parcelas.map((p, idx) => {
      let dueDate = p.dataVencimento;
      if (!dueDate && lastValidDate) {
        dueDate = addMonthsPreservingDayServer(lastValidDate, idx - lastValidIdx);
      }
      if (dueDate) {
        lastValidDate = dueDate;
        lastValidIdx = idx;
      }
      return {
        numeroParcela: idx + 1,
        valorParcela: p.valorParcela,
        dataVencimento: dueDate,
        descricao: p.descricao || (parcelas.length > 1 ? `${idx + 1}ª Parcela (${idx + 1}/${parcelas.length})` : 'Parcela Única (1/1)')
      };
    });

    // If all installments have positive values, trust their exact sum as valorComissao
    const allHaveValue = parcelas.every((p) => p.valorParcela > 0);
    const sumParcelas = Math.round(parcelas.reduce((acc, p) => acc + p.valorParcela, 0) * 100) / 100;
    if (allHaveValue && sumParcelas > 0) {
      valorComissao = sumParcelas;
    } else if (!allHaveValue && valorComissao > 0) {
      const baseVal = Math.floor((valorComissao / parcelas.length) * 100) / 100;
      const diffCents = Math.round((valorComissao - baseVal * parcelas.length) * 100) / 100;
      parcelas = parcelas.map((p, idx) => ({
        ...p,
        valorParcela: p.valorParcela > 0
          ? p.valorParcela
          : (idx === parcelas.length - 1 ? Math.round((baseVal + diffCents) * 100) / 100 : baseVal)
      }));
    }

    if (parcelas[0]?.dataVencimento) {
      dataVencimentoNF = parcelas[0].dataVencimento;
    }
  } else if (declaredCount > 1 && valorComissao > 0) {
    // Gemini reported count + total without expanding individual items
    const baseVal = Math.floor((valorComissao / declaredCount) * 100) / 100;
    const diffCents = Math.round((valorComissao - baseVal * declaredCount) * 100) / 100;
    parcelas = Array.from({ length: declaredCount }, (_, idx) => ({
      numeroParcela: idx + 1,
      valorParcela: idx === declaredCount - 1 ? Math.round((baseVal + diffCents) * 100) / 100 : baseVal,
      dataVencimento: anchorDate ? addMonthsPreservingDayServer(anchorDate, idx) : '',
      descricao: `${idx + 1}ª Parcela (${idx + 1}/${declaredCount})`
    }));
    if (parcelas[0]?.dataVencimento) {
      dataVencimentoNF = parcelas[0].dataVencimento;
    }
  } else if (valorComissao > 0 || dataVencimentoNF) {
    parcelas = [{
      numeroParcela: 1,
      valorParcela: valorComissao,
      dataVencimento: dataVencimentoNF,
      descricao: 'Parcela Única (1/1)'
    }];
  }

  const finalNumParcelas = Math.max(1, parcelas.length || declaredCount);
  const isPaymentOnly = Boolean(data.isPaymentOnly) || (!clube && !atleta && !dataContrato && !tipoContrato);

  return {
    isPaymentOnly,
    numeroContrato,
    clienteNome,
    clube,
    atleta,
    tipoContrato,
    dataContrato,
    clienteCnpjCpf,
    servicoDescricao,
    moeda,
    valorBaseContrato,
    percentualComissao,
    valorComissao,
    dataVencimentoNF,
    eParcelado: finalNumParcelas > 1,
    numeroParcelas: finalNumParcelas,
    parcelas,
    observacoes
  };
}

// Endpoint: Analyze PDF Contract using Gemini Interactions API (multimodal document + pdf-parse text aid)
app.post("/api/contracts/analyze", (req, res, next) => {
  upload.single("pdfFile")(req, res, (err) => {
    if (err) {
      console.error("Erro de upload no multer ao receber PDF:", err);
      return res.status(400).json({
        error: `Erro ao carregar o PDF: ${err.message || 'Tamanho limite de 15MB excedido.'}`
      });
    }
    next();
  });
}, async (req: express.Request, res: express.Response) => {
  try {
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      return res.status(400).json({ error: "Nenhum arquivo PDF válido foi enviado." });
    }

    const hasPdfMagic = file.buffer.subarray(0, 5).toString("ascii").startsWith("%PDF-");
    const isPdf = hasPdfMagic || file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
    if (!isPdf) {
      return res.status(400).json({ error: "Formato inválido. Selecione um arquivo PDF (.pdf)." });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Serviço de leitura de PDF indisponível: chave da IA não configurada no servidor."
      });
    }

    // Extract raw text via pdf-parse safely (supplementary cross-check + text fallback)
    const pdfText = await extractPdfTextSafe(file.buffer);
    console.log(`[PDF ANALYZE] "${file.originalname}" (${file.size} bytes) - pdf-parse: ${pdfText.length} chars`);

    const base64Pdf = file.buffer.toString("base64");
    const todayIso = formatLocalIsoDate(new Date());

    const promptText = `Analise TODAS as páginas do contrato PDF em anexo (inclusive tabelas, anexos, quadros resumo e páginas digitalizadas/imagem).
Data de referência atual: ${todayIso}.
Arquivo: ${file.originalname}
${pdfText.length > 40 ? `\nTEXTO EXTRAÍDO COMO APOIO (confira sempre contra o PDF visual, especialmente tabelas e datas):\n"""\n${pdfText.substring(0, 30000)}\n"""\n` : '\nObservação: Este PDF parece ser digitalizado/imagem; leia diretamente cada página visualmente com máxima atenção.\n'}
Extraia clube, atleta, contratante, CNPJ/CPF, tipo do contrato, data do contrato, valor total da comissão (soma das parcelas), moeda e TODAS as parcelas com seus valores e datas exatas de vencimento.`;

    try {
      let rawExtracted: any;
      try {
        rawExtracted = await callGeminiContractExtraction(ai, [
          {
            type: "document",
            mime_type: "application/pdf",
            data: base64Pdf
          },
          {
            type: "text",
            text: promptText
          }
        ], "low");
      } catch (docErr: any) {
        if (pdfText.length > 40) {
          console.warn("[PDF ANALYZE] Leitura multimodal falhou, tentando fallback com texto extraído do PDF:", docErr?.message || docErr);
          rawExtracted = await callGeminiContractExtraction(
            ai,
            `Analise o texto extraído do contrato PDF "${file.originalname}". Data atual: ${todayIso}.\n\n"""\n${pdfText.substring(0, 35000)}\n"""\n\nExtraia clube, atleta, contratante, CNPJ/CPF, tipo do contrato, data do contrato, valor total da comissão (soma das parcelas), moeda e TODAS as parcelas com seus valores e datas exatas de vencimento.`,
            "low"
          );
        } else {
          throw docErr;
        }
      }

      const normalized = normalizeContractExtraction(rawExtracted);
      console.log(`[PDF ANALYZE] Extraído com sucesso: clube="${normalized.clube}", atleta="${normalized.atleta}", total=${normalized.valorComissao}, parcelas=${normalized.parcelas.length}`);

      return res.json({
        success: true,
        source: "gemini",
        textChars: pdfText.length,
        filename: file.originalname,
        data: normalized
      });
    } catch (geminiErr: any) {
      const friendly = getFriendlyGeminiError(geminiErr);
      return res.status(friendly.status).json({ error: friendly.message });
    }
  } catch (error: any) {
    console.error("Erro geral no endpoint /api/contracts/analyze:", error);
    return res.status(500).json({
      error: "Ocorreu um erro inesperado ao processar este PDF.",
      details: error?.message || String(error)
    });
  }
});

// Endpoint: Analyze pasted contract text OR payment-only installment snippet
app.post("/api/contracts/analyze-text", async (req: express.Request, res: express.Response) => {
  try {
    const { contractText } = req.body || {};
    if (!contractText || typeof contractText !== "string" || !contractText.trim()) {
      return res.status(400).json({ error: "Cole o texto do contrato ou a parte dos pagamentos antes de analisar." });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Serviço de leitura de texto indisponível: chave da IA não configurada no servidor."
      });
    }

    const trimmedText = contractText.trim();
    const todayIso = formatLocalIsoDate(new Date());
    console.log(`[TEXT ANALYZE] Recebidos ${trimmedText.length} caracteres.`);

    const promptText = `Analise o trecho abaixo. Ele pode ser um contrato completo OU APENAS a cláusula/tabela/lista de pagamentos e parcelas.
Data de referência atual: ${todayIso}.

TRECHO FORNECIDO:
"""
${trimmedText.substring(0, 30000)}
"""

Instruções adicionais:
- Se o trecho contiver APENAS pagamentos/parcelas/vencimentos (sem clube, atleta ou cabeçalho), marque "isPaymentOnly": true e deixe "clube", "atleta", "clienteNome", "tipoContrato", "dataContrato", "numeroContrato" e "clienteCnpjCpf" como string vazia "".
- Extraia TODAS as parcelas com exatidão (valores diferentes ou iguais, datas exatas, ou datas mensais/bimestrais/trimestrais geradas a partir do 1º vencimento quando indicado).
- "valorComissao" deve ser a soma exata de todas as parcelas.
- Todas as datas devem ser retornadas no formato YYYY-MM-DD.
- Se uma parcela citar apenas mês/ano (ex: "abril/2026" ou "todo dia 10 a partir de maio/2026"), use o dia informado (ou dia 01 se nenhum dia for especificado) no formato YYYY-MM-DD e explique em "observacoes".`;

    try {
      const rawExtracted = await callGeminiContractExtraction(ai, promptText, "minimal");
      const normalized = normalizeContractExtraction(rawExtracted);
      console.log(`[TEXT ANALYZE] Extraído com sucesso (paymentOnly=${normalized.isPaymentOnly}): clube="${normalized.clube}", total=${normalized.valorComissao}, parcelas=${normalized.parcelas.length}`);

      return res.json({
        success: true,
        source: "gemini",
        data: normalized
      });
    } catch (geminiErr: any) {
      const friendly = getFriendlyGeminiError(geminiErr);
      return res.status(friendly.status).json({ error: friendly.message });
    }
  } catch (err: any) {
    console.error("Erro no endpoint /api/contracts/analyze-text:", err);
    return res.status(500).json({
      error: "Erro interno ao processar o texto.",
      details: err?.message
    });
  }
});

// Helper: Clean Google App Passwords / SMTP Passwords (strip spaces, quotes, dashes)
function cleanSmtpPassword(rawPass?: string): string {
  if (!rawPass) return '';
  return rawPass.replace(/[\s"'-]/g, '').trim();
}

// In-memory store for email settings and records to support background cron jobs & manual test emails
interface ServerEmailSettings {
  senderEmail: string;
  recipientEmails: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  enableMonthlyCron: boolean;
}

let savedEmailSettings: ServerEmailSettings = {
  senderEmail: process.env.SMTP_USER || process.env.GMAIL_USER || "tavopinto@gmail.com",
  recipientEmails: "marcio@marciobittencourt.com.br, gustavo@marciobittencourt.com.br, tavopinto@gmail.com",
  smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
  smtpPort: parseInt(process.env.SMTP_PORT || "587", 10),
  smtpUser: process.env.SMTP_USER || process.env.GMAIL_USER || "tavopinto@gmail.com",
  smtpPass: cleanSmtpPassword(process.env.SMTP_PASS || process.env.GMAIL_PASS || process.env.SMTP_PASSWORD || ""),
  enableMonthlyCron: true
};

let savedRecordsStore: any[] = [];

// Helper: Separate Athlete from Club on server if glued
function cleanClubeAndAtletaInServer(rawClube?: string, rawAtleta?: string, rawClienteNome?: string) {
  let clubeInput = (rawClube || rawClienteNome || '').trim();
  let atletaInput = (rawAtleta || '').trim();

  if (atletaInput === '-' || atletaInput === 'Pendente' || atletaInput === 'Não informado') {
    atletaInput = '';
  }

  const nonAthleteTerms = [
    's.a.', 'sa', 'ltda', 'eireli', 'me', 'epp', 'sociedade', 'futebol', 'base',
    'intermediação', 'intermediacao', 'renovação', 'renovacao', 'empréstimo', 'emprestimo',
    'transferência', 'transferencia', 'representação', 'representacao', 'assessoria',
    'consultoria', 'comissão', 'comissao', 'direitos', 'imagem', 'parcela', 'contrato', 'saf'
  ];

  const isNonAthlete = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || /^\d+$/.test(trimmed) || trimmed.length < 2) return true;
    const lower = trimmed.toLowerCase();
    return nonAthleteTerms.some(term => lower === term || lower.startsWith(term + ' '));
  };

  let extractedClube = clubeInput;
  let extractedAtleta = atletaInput;

  const parenRegex = /[\(\[\{]([^\)\]\}]+)[\)\]\}]/g;
  let match: RegExpExecArray | null;

  while ((match = parenRegex.exec(clubeInput)) !== null) {
    const inside = match[1].trim();
    if (inside && !isNonAthlete(inside)) {
      extractedAtleta = inside;
      extractedClube = clubeInput.replace(match[0], '').replace(/\s+/g, ' ').trim();
      break;
    }
  }

  if (!extractedAtleta) {
    const separators = [/ \- /, / – /, / \/ /, / \| /, / : /];
    for (const sep of separators) {
      if (sep.test(clubeInput)) {
        const parts = clubeInput.split(sep).map(p => p.trim()).filter(Boolean);
        if (parts.length >= 2 && !isNonAthlete(parts[1])) {
          extractedClube = parts[0];
          extractedAtleta = parts.slice(1).join(' - ');
          break;
        }
      }
    }
  }

  extractedClube = extractedClube.replace(/[-–/|:\s]+$/, '').trim();

  return {
    clube: extractedClube || rawClube || rawClienteNome || '-',
    atleta: extractedAtleta || atletaInput || '-'
  };
}

// Endpoint: Save Email Settings & Credentials in Server Memory
app.post("/api/email/save-settings", (req, res) => {
  const { senderEmail, recipientEmails, smtpPass, smtpUser, smtpHost, enableMonthlyCron, records } = req.body;
  if (senderEmail) savedEmailSettings.senderEmail = senderEmail;
  if (recipientEmails) savedEmailSettings.recipientEmails = recipientEmails;
  if (smtpUser) savedEmailSettings.smtpUser = smtpUser;
  if (senderEmail && !smtpUser) savedEmailSettings.smtpUser = senderEmail;
  if (smtpPass !== undefined) savedEmailSettings.smtpPass = cleanSmtpPassword(smtpPass);
  if (smtpHost) savedEmailSettings.smtpHost = smtpHost;
  if (enableMonthlyCron !== undefined) savedEmailSettings.enableMonthlyCron = enableMonthlyCron;
  if (Array.isArray(records) && records.length > 0) savedRecordsStore = records;

  console.log(`[Email Settings Saved] Sender: ${savedEmailSettings.senderEmail}, User: ${savedEmailSettings.smtpUser}, Has Pass: ${!!savedEmailSettings.smtpPass}`);
  return res.json({
    success: true,
    hasSmtpPass: !!savedEmailSettings.smtpPass,
    message: "Configurações de e-mail e credenciais salvas no servidor!"
  });
});

// Endpoint: Get Email Settings Status
app.get("/api/email/settings", (_req, res) => {
  return res.json({
    success: true,
    settings: {
      senderEmail: savedEmailSettings.senderEmail,
      recipientEmails: savedEmailSettings.recipientEmails,
      smtpHost: savedEmailSettings.smtpHost,
      smtpUser: savedEmailSettings.smtpUser,
      enableMonthlyCron: savedEmailSettings.enableMonthlyCron,
      hasSmtpPass: !!savedEmailSettings.smtpPass
    }
  });
});

// Endpoint: Test SMTP Authentication Connection
app.post("/api/email/test-connection", async (req, res) => {
  try {
    const smtpUser = req.body.smtpUser || req.body.senderEmail || savedEmailSettings.smtpUser || savedEmailSettings.senderEmail;
    const rawPass = req.body.smtpPass !== undefined ? req.body.smtpPass : savedEmailSettings.smtpPass;
    const smtpPass = cleanSmtpPassword(rawPass);
    const smtpHost = req.body.smtpHost || savedEmailSettings.smtpHost || "smtp.gmail.com";
    const smtpPort = parseInt(process.env.SMTP_PORT || "587", 10);

    if (!smtpPass) {
      return res.status(400).json({
        success: false,
        message: "⚠️ Nenhuma 'Senha de App do Gmail' foi informada. Acesse myaccount.google.com/apppasswords para gerar a senha de 16 letras do Google."
      });
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: { user: smtpUser, pass: smtpPass }
    });

    await transporter.verify();
    return res.json({
      success: true,
      message: `✅ Autenticação SMTP com o Gmail (${smtpUser}) realizada com SUCESSO!`
    });
  } catch (err: any) {
    console.error("[SMTP Verify Error]:", err);
    const errMsg = err?.message || '';
    let userMsg = `❌ Falha na autenticação SMTP: ${errMsg}`;
    if (errMsg.includes('535') || errMsg.includes('Invalid login') || errMsg.includes('Username and Password not accepted')) {
      userMsg = `🔒 Falha de Login no Gmail (Erro 535):\nO Google recusou a senha para (${req.body.smtpUser || req.body.senderEmail || 'seu e-mail'}).\n• Não use sua senha normal do e-mail. Crie uma 'Senha de App' de 16 letras em myaccount.google.com/apppasswords.\n• Verifique se a conta Google onde gerou a senha é exatamente o mesmo e-mail digitado no campo de Remetente.`;
    } else if (errMsg.includes('534-5.7.9') || errMsg.includes('Application-specific password required')) {
      userMsg = `🔒 O Gmail exige 'Senha de App' (Erro 534-5.7.9). Acesse myaccount.google.com/apppasswords e crie uma senha de 16 caracteres.`;
    }
    return res.status(400).json({ success: false, message: userMsg });
  }
});

// Endpoint: Send Email Dispatch / Simulation
app.post("/api/send-email", async (req, res) => {
  try {
    const { userEmail, subject, records, messageText } = req.body;

    const targetUserEmail = userEmail || req.body.recipientEmails || savedEmailSettings.recipientEmails;
    if (!targetUserEmail) {
      return res.status(400).json({ error: "E-mail de destino não informado." });
    }

    const recordsToUse = (Array.isArray(records) && records.length > 0) ? records : savedRecordsStore;

    // Prepare Excel Attachment Buffer matching exact 11 columns
    const dataForSheet = (recordsToUse || []).map((rec: any) => {
      const cleaned = cleanClubeAndAtletaInServer(rec.clube, rec.atleta, rec.clienteNome);
      return {
        'DATA': rec.dataVencimentoNF || '',
        'VALOR MMB': rec.valorComissao || 0,
        'Clube': cleaned.clube,
        'Atleta': cleaned.atleta,
        'Tipo de contrato': rec.tipoContrato || rec.servicoDescricao || 'Intermediação',
        'NF': rec.numeroNF || 'Não emitida',
        'Parcelas': `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`,
        'Pagamento': rec.dataPagamento || 'Pendente',
        'PAGO OU NÃO': rec.pagoOuNao || (rec.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO'),
        'Data do contrato': rec.dataContrato || '',
        'OBS': rec.observacoes || ''
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(dataForSheet);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Comissões');
    const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
    const base64Excel = excelBuffer.toString('base64');
    const filename = `Controle_Comissoes_NFs_${new Date().toISOString().slice(0,10)}.xlsx`;

    const effectiveSmtpHost = req.body.smtpHost || savedEmailSettings.smtpHost || "smtp.gmail.com";
    const effectiveSmtpPort = parseInt(process.env.SMTP_PORT || "587", 10);
    const effectiveSmtpUser = req.body.smtpUser || req.body.senderEmail || savedEmailSettings.smtpUser || savedEmailSettings.senderEmail;
    const rawPass = req.body.smtpPass !== undefined ? req.body.smtpPass : savedEmailSettings.smtpPass;
    const effectiveSmtpPass = cleanSmtpPassword(rawPass);

    if (!effectiveSmtpPass) {
      return res.json({
        success: false,
        realEmailSent: false,
        message: `⚠️ O e-mail NÃO foi enviado por falta da Senha de App do Gmail. Insira a 'Senha de App de 16 caracteres' em myaccount.google.com/apppasswords para habilitar o envio direto.`,
        attachmentName: filename,
        attachmentBase64: base64Excel
      });
    }

    try {
      const transporter = nodemailer.createTransport({
        host: effectiveSmtpHost,
        port: effectiveSmtpPort,
        secure: effectiveSmtpPort === 465,
        auth: {
          user: effectiveSmtpUser,
          pass: effectiveSmtpPass
        }
      });

      const toList = targetUserEmail.split(',').map((e: string) => e.trim()).filter(Boolean);

      await transporter.sendMail({
        from: `"Márcio Bittencourt Sports" <${effectiveSmtpUser}>`,
        to: toList,
        subject: subject || "📊 [MBS] Planilha de Controle de Comissões e NFs Atualizada",
        text: messageText || `Olá!\n\nSegue em anexo a planilha de comissões e notas fiscais atualizada com os novos contratos cadastrados.\n\nTotal de Registros: ${recordsToUse.length}\n\nAtenciosamente,\nMárcio Bittencourt Sports`,
        attachments: [
          {
            filename,
            content: excelBuffer
          }
        ]
      });

      console.log(`[Nodemailer SUCCESS] E-mail enviado com sucesso via SMTP para ${targetUserEmail}`);
      return res.json({
        success: true,
        realEmailSent: true,
        message: `🚀 E-mail enviado de verdade via Gmail/SMTP (${effectiveSmtpUser}) para ${targetUserEmail}!`,
        dispatchedAt: new Date().toISOString(),
        recipientEmail: targetUserEmail,
        attachmentName: filename,
        attachmentBase64: base64Excel
      });
    } catch (smtpErr: any) {
      console.error("[Nodemailer Error]:", smtpErr);
      const errMsg = smtpErr?.message || '';
      let emailNotice = `❌ Falha no envio por SMTP: ${errMsg}`;
      if (errMsg.includes('535') || errMsg.includes('Invalid login') || errMsg.includes('Username and Password not accepted')) {
        emailNotice = `🔒 Falha de Login no Gmail (Erro 535): O Google recusou a senha para (${effectiveSmtpUser}). Crie uma 'Senha de App' de 16 letras em myaccount.google.com/apppasswords e verifique se o e-mail de remetente é exatamente o mesmo da conta Google onde a senha foi gerada.`;
      } else if (errMsg.includes('534-5.7.9') || errMsg.includes('Application-specific password required')) {
        emailNotice = `🔒 O Gmail exige 'Senha de App' (Erro 534-5.7.9). Acesse myaccount.google.com/apppasswords na sua Conta Google (${effectiveSmtpUser}), crie uma 'Senha de App de 16 caracteres' e cole no modal.`;
      }
      return res.json({
        success: false,
        realEmailSent: false,
        message: emailNotice
      });
    }

  } catch (error: any) {
    console.error("Erro no envio de e-mail:", error);
    return res.status(500).json({
      error: "Erro ao processar o envio de e-mail.",
      details: error.message || String(error)
    });
  }
});

// Core Function: Send Monthly NF Report
async function sendMonthlyReportInternal(options: {
  senderEmail?: string;
  recipientEmails?: string;
  records?: any[];
  month?: number;
  year?: number;
  customSmtpUser?: string;
  customSmtpPass?: string;
  customSmtpHost?: string;
}) {
  const {
    senderEmail = savedEmailSettings.senderEmail || "tavopinto@gmail.com",
    recipientEmails = savedEmailSettings.recipientEmails || "marcio@marciobittencourt.com.br, gustavo@marciobittencourt.com.br, tavopinto@gmail.com",
    records = savedRecordsStore,
    month,
    year,
    customSmtpUser,
    customSmtpPass,
    customSmtpHost
  } = options;

  const now = new Date();
  const targetMonth = month ? parseInt(String(month), 10) : (now.getMonth() + 1);
  const targetYear = year ? parseInt(String(year), 10) : now.getFullYear();

  const monthNames = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
  ];
  const monthName = monthNames[targetMonth - 1] || "Atual";

  const targetMonthStr = targetMonth.toString().padStart(2, '0');
  const recordsToFilter = (Array.isArray(records) && records.length > 0) ? records : savedRecordsStore;

  const finalRecordsToReport = recordsToFilter.filter((rec: any) => {
    const d = rec.dataVencimentoNF || rec.dataContrato;
    if (!d) return false;
    if (d.includes('-')) {
      const parts = d.split('-');
      return parts[1] === targetMonthStr && parts[0] === targetYear.toString();
    }
    if (d.includes('/')) {
      const parts = d.split('/');
      return parts[1] === targetMonthStr && parts[2] === targetYear.toString();
    }
    return false;
  });

  const totalValue = finalRecordsToReport.reduce((acc: number, r: any) => acc + (r.valorComissao || 0), 0);
  const formattedTotal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalValue);

  const formatDateBr = (d?: string) => {
    if (!d) return '';
    if (d.includes('/')) return d;
    const parts = d.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return d;
  };

  const dataForSheet = finalRecordsToReport.map((rec: any) => {
    const cleaned = cleanClubeAndAtletaInServer(rec.clube, rec.atleta, rec.clienteNome);
    return {
      'DATA': formatDateBr(rec.dataVencimentoNF),
      'VALOR MMB': rec.valorComissao || 0,
      'Clube': cleaned.clube,
      'Atleta': cleaned.atleta,
      'Tipo de contrato': rec.tipoContrato || 'Intermediação',
      'NF': rec.numeroNF || 'A EMITIR',
      'Parcelas': `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`,
      'Pagamento': rec.dataPagamento || 'Pendente',
      'PAGO OU NÃO': rec.pagoOuNao || (rec.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO'),
      'Data do contrato': formatDateBr(rec.dataContrato),
      'OBS': rec.observacoes || ''
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(dataForSheet);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, `NFs ${monthName}`);
  const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
  const filename = `Relatorio_NFs_Emitir_${monthName}_${targetYear}.xlsx`;

  let realEmailSent = false;
  let emailNotice = '';

  const effectiveSmtpHost = customSmtpHost || savedEmailSettings.smtpHost || "smtp.gmail.com";
  const effectiveSmtpPort = parseInt(process.env.SMTP_PORT || "587", 10);
  const effectiveSmtpUser = customSmtpUser || senderEmail || savedEmailSettings.smtpUser || savedEmailSettings.senderEmail;
  const rawPass = customSmtpPass !== undefined ? customSmtpPass : savedEmailSettings.smtpPass;
  const effectiveSmtpPass = cleanSmtpPassword(rawPass);

  if (effectiveSmtpHost && effectiveSmtpUser && effectiveSmtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: effectiveSmtpHost,
        port: effectiveSmtpPort,
        secure: effectiveSmtpPort === 465,
        auth: { user: effectiveSmtpUser, pass: effectiveSmtpPass }
      });

      const toList = recipientEmails.split(',').map((e: string) => e.trim()).filter(Boolean);

      const emailHtml = `
        <div style="font-family: Arial, sans-serif; max-width: 650px; margin: 0 auto; background: #ffffff; border: 3px solid #18181b; padding: 20px;">
          <div style="background: #18181b; color: #ffffff; padding: 15px; font-size: 16px; font-weight: 900; text-transform: uppercase;">
            📊 Relatório do Dia 1º — Notas Fiscais a Emitir em 01/${targetMonthStr}/${targetYear}
          </div>
          <div style="padding: 15px 0;">
            <p style="font-size: 14px; font-weight: bold; color: #18181b;">Olá, Márcio e Gustavo!</p>
            <p style="font-size: 13px; color: #3f3f46;">Segue o relatório automático de Notas Fiscais a serem emitidas referente ao mês de <strong>${monthName} de ${targetYear}</strong>:</p>
            <div style="background: #fef3c7; border: 2px solid #18181b; padding: 12px; margin: 15px 0; font-size: 13px;">
              <strong>• Total de NFs a Emitir no Mês:</strong> ${finalRecordsToReport.length} contrato(s)<br/>
              <strong>• Valor Total em Comissões:</strong> ${formattedTotal}
            </div>
            <p style="font-size: 12px; font-weight: bold; color: #18181b;">A planilha em Excel detalhada está anexada a este e-mail.</p>
          </div>
          <div style="border-top: 2px solid #18181b; padding-top: 10px; font-size: 11px; color: #71717a; font-weight: bold;">
            Márcio Bittencourt Sports — Sistema de Controle Automático de Comissões e NFs
          </div>
        </div>
      `;

      await transporter.sendMail({
        from: `"Gustavo Pinto - MBS" <${effectiveSmtpUser}>`,
        to: toList,
        subject: `📊 [MBS] Relatório de Notas Fiscais a Emitir — 01/${targetMonthStr}/${targetYear} (${finalRecordsToReport.length} NFs - ${formattedTotal})`,
        html: emailHtml,
        attachments: [{ filename, content: excelBuffer }]
      });

      realEmailSent = true;
      emailNotice = `🚀 E-mail enviado com SUCESSO via Gmail/SMTP (${effectiveSmtpUser}) para ${recipientEmails}! (${finalRecordsToReport.length} NFs - ${formattedTotal})`;
      console.log(`[Nodemailer Monthly SUCCESS] Relatório enviado via SMTP para ${recipientEmails}`);
    } catch (smtpErr: any) {
      console.error("[Nodemailer Monthly Error]:", smtpErr);
      const errMsg = smtpErr?.message || '';
      if (errMsg.includes('535') || errMsg.includes('Invalid login') || errMsg.includes('Username and Password not accepted')) {
        emailNotice = `🔒 Falha de Login no Gmail (Erro 535): O Google recusou a senha para (${effectiveSmtpUser}). Crie uma 'Senha de App' de 16 letras em myaccount.google.com/apppasswords e verifique se o e-mail de remetente é exatamente o mesmo da conta Google onde a senha foi gerada.`;
      } else if (errMsg.includes('534-5.7.9') || errMsg.includes('Application-specific password required')) {
        emailNotice = `🔒 Erro no Gmail (534-5.7.9): A 'Senha de App' inserida está incorreta ou expirou. Crie uma nova senha de 16 letras em myaccount.google.com/apppasswords na sua Conta Google (${effectiveSmtpUser}) e cole no campo 'Senha de App do Gmail'.`;
      } else {
        emailNotice = `❌ Falha ao autenticar no servidor SMTP (${errMsg}). Verifique a Senha de App de 16 caracteres.`;
      }
    }
  } else {
    emailNotice = `⚠️ O e-mail NÃO foi enviado: A Senha de App do Gmail de 16 caracteres não foi informada. Acesse myaccount.google.com/apppasswords para gerar a senha e cole no campo abaixo.`;
    console.warn(`[Monthly Email Dispatcher] Nenhuma Senha de App do Gmail configurada.`);
  }

  return {
    success: realEmailSent,
    realEmailSent,
    message: emailNotice,
    itemCount: finalRecordsToReport.length,
    totalValue,
    formattedTotal,
    attachmentName: filename
  };
}

// Endpoint: Send Monthly NF Report (Disparo do Dia 1º do Mês)
app.post("/api/send-monthly-report", async (req, res) => {
  try {
    const {
      senderEmail,
      recipientEmails,
      records,
      month,
      year,
      smtpUser: customSmtpUser,
      smtpPass: customSmtpPass,
      smtpHost: customSmtpHost
    } = req.body;

    if (Array.isArray(records) && records.length > 0) {
      savedRecordsStore = records;
    }

    const result = await sendMonthlyReportInternal({
      senderEmail,
      recipientEmails,
      records,
      month,
      year,
      customSmtpUser,
      customSmtpPass,
      customSmtpHost
    });

    return res.json({
      ...result,
      dispatchedAt: new Date().toISOString()
    });

  } catch (error: any) {
    console.error("Erro no envio do relatório mensal:", error);
    return res.status(500).json({
      error: "Erro ao gerar ou enviar o relatório mensal de NFs.",
      details: error.message || String(error)
    });
  }
});

// Cron Job: Runs automatically every 1st day of the month at 08:00 AM
cron.schedule("0 8 1 * *", async () => {
  console.log("⏰ [CRON AUTOMÁTICO - DIA 01 DO MÊS] Iniciando disparo automático do relatório mensal de NFs...");
  if (!savedEmailSettings.enableMonthlyCron) {
    console.log("[Cron Skip] Disparo automático desativado nas configurações.");
    return;
  }
  const result = await sendMonthlyReportInternal({});
  console.log(`[Cron Result Dia 01]: ${result.message}`);
});

// Helper: Resolve clean spreadsheet ID from URL or ID string
function extractCleanSpreadsheetId(raw?: string): string {
  const val = (raw || '').trim();
  if (val.includes('/d/')) {
    const match = val.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (match) return match[1];
  }
  return val;
}

// Helper: Fetch spreadsheet metadata to discover actual sheet/tab title instead of hardcoding
async function resolveSheetTabTitle(sheets: any, spreadsheetId: string, preferredName?: string): Promise<string> {
  try {
    const meta = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets.properties.title'
    });
    const titles: string[] = (meta.data?.sheets || [])
      .map((s: any) => s?.properties?.title)
      .filter(Boolean);
    if (titles.length > 0) {
      if (preferredName) {
        const exact = titles.find((t) => t.toLowerCase() === preferredName.trim().toLowerCase());
        if (exact) return exact;
      }
      return titles[0];
    }
  } catch (e) {
    console.warn('[Sheets Metadata Warning]:', (e as any)?.message || e);
  }
  return preferredName || 'Página1';
}

// Helper: Build 12-column MMB Sports row from a CommissionRecord
function buildSheetRowFromRecord(rec: any) {
  const formatDateBr = (d?: string) => {
    if (!d) return '';
    if (d.includes('/')) return d;
    const parts = d.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return d;
  };
  const cleaned = cleanClubeAndAtletaInServer(rec.clube, rec.atleta, rec.clienteNome);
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
    Number(rec.valorComissao) || 0,
    cleaned.clube,
    cleaned.atleta,
    rec.tipoContrato || rec.servicoDescricao || 'Intermediação',
    nfDisplay,
    `${rec.parcelaAtual || 1}/${rec.totalParcelas || 1}`,
    rec.dataPagamento ? formatDateBr(rec.dataPagamento) : (rec.statusPagamento === 'Pago' ? 'Pago' : 'Pendente'),
    rec.pagoOuNao || (rec.statusPagamento === 'Pago' ? 'SIM (PAGO)' : 'NÃO'),
    formatDateBr(rec.dataContrato || rec.criadoEm?.split('T')[0]),
    (rec.observacoes || '').replace(/[\r\n\t]/g, ' '),
    rec.id || ''
  ];
}

const MMB_SHEETS_HEADERS = [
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
  "OBS",
  "ID_APP"
];

// Endpoint: Sync all records to Google Sheets (preserves header if present, updates item rows)
app.post("/api/sheets/sync", async (req, res) => {
  try {
    const { spreadsheetId, records, accessToken, sheetName = "Página1", webAppUrl } = req.body;
    const cleanId = extractCleanSpreadsheetId(spreadsheetId);
    const headers = MMB_SHEETS_HEADERS;
    const itemRows = (records || []).map((rec: any) => buildSheetRowFromRecord(rec));

    // 1. Try Google Apps Script WebApp direct execution if configured
    let webAppError: string | null = null;
    if (webAppUrl && webAppUrl.trim().startsWith("http")) {
      const cleanWebAppUrl = webAppUrl.trim();
      try {
        console.log(`[Google Sheets] Sincronizando via Google Apps Script WebApp: ${cleanWebAppUrl}`);
        const appRes = await fetch(cleanWebAppUrl, {
          method: "POST",
          // text/plain avoids CORS/redirect quirks while Apps Script still parses e.postData.contents as JSON
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          redirect: "follow",
          signal: AbortSignal.timeout(25000),
          body: JSON.stringify({
            action: "sync",
            spreadsheetId: cleanId,
            sheetName,
            headers,
            rows: itemRows
          })
        });

        const rawText = await appRes.text();
        let parsed: any = null;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          if (rawText.includes("<html") || rawText.includes("accounts.google.com") || rawText.includes("ServiceLogin")) {
            webAppError = "O link do Apps Script pediu login do Google. No editor do Apps Script, vá em 'Implantar > Gerenciar implantações > Editar', selecione 'Quem pode acessar: Qualquer pessoa' e publique nova versão.";
          } else if (appRes.status === 404) {
            webAppError = "URL do Apps Script não encontrada (404). Verifique se você copiou o link completo terminado em /exec.";
          } else {
            webAppError = `Resposta inesperada do Apps Script (HTTP ${appRes.status}). Reimplante o Web App como 'Qualquer pessoa'.`;
          }
        }

        if (appRes.ok && parsed && parsed.status === "success") {
          return res.json({
            success: true,
            via: "webapp",
            message: `Sincronizado com sucesso na planilha via Apps Script! (${itemRows.length} registros)`,
            updatedRows: itemRows.length,
            spreadsheetId: cleanId
          });
        } else if (parsed && parsed.status === "error") {
          webAppError = parsed.message || "Erro retornado pelo Google Apps Script.";
        }
      } catch (scriptErr: any) {
        const isTimeout = scriptErr?.name === 'TimeoutError' || scriptErr?.name === 'AbortError';
        webAppError = isTimeout
          ? "O Apps Script demorou mais de 25s para responder. Tente novamente em instantes."
          : (scriptErr?.message || "Falha de conexão com o link do Apps Script.");
        console.warn("[Google Sheets Apps Script Warning]:", scriptErr);
      }
    }

    // 2. Try Google Sheets API v4 with OAuth token
    if (accessToken && cleanId) {
      try {
        const sheets = getSheetsClient(accessToken);
        if (sheets) {
          const tabTitle = await resolveSheetTabTitle(sheets, cleanId, sheetName);
          const escapedTab = tabTitle.replace(/'/g, "''");
          const sheetPrefix = `'${escapedTab}'!`;

          // Ensure header row exists in A1:L1
          let hasHeader = false;
          try {
            const getHead = await sheets.spreadsheets.values.get({
              spreadsheetId: cleanId,
              range: `${sheetPrefix}A1:L1`
            });
            if (getHead.data.values && getHead.data.values.length > 0 && getHead.data.values[0].length > 0) {
              hasHeader = true;
              // Ensure column L header has ID_APP if row 1 only had A:K
              if (!getHead.data.values[0][11]) {
                await sheets.spreadsheets.values.update({
                  spreadsheetId: cleanId,
                  range: `${sheetPrefix}L1`,
                  valueInputOption: "USER_ENTERED",
                  requestBody: { values: [["ID_APP"]] }
                });
              }
            }
          } catch {
            hasHeader = false;
          }

          if (hasHeader) {
            try {
              await sheets.spreadsheets.values.clear({
                spreadsheetId: cleanId,
                range: `${sheetPrefix}A2:L5000`
              });
            } catch {
              // ignore clear error
            }
            if (itemRows.length > 0) {
              await sheets.spreadsheets.values.update({
                spreadsheetId: cleanId,
                range: `${sheetPrefix}A2`,
                valueInputOption: "USER_ENTERED",
                requestBody: { values: itemRows }
              });
            }
          } else {
            await sheets.spreadsheets.values.update({
              spreadsheetId: cleanId,
              range: `${sheetPrefix}A1`,
              valueInputOption: "USER_ENTERED",
              requestBody: { values: [headers, ...itemRows] }
            });
          }

          return res.json({
            success: true,
            via: "oauth",
            tabTitle,
            message: `Sincronizado com sucesso na planilha (${tabTitle})! (${itemRows.length} registros)`,
            updatedRows: itemRows.length,
            spreadsheetId: cleanId
          });
        }
      } catch (sheetsApiErr: any) {
        console.error("Erro na API do Google Sheets:", sheetsApiErr?.message || sheetsApiErr);
        const errMsg = String(sheetsApiErr?.message || '');
        if (errMsg.includes('401') || errMsg.includes('invalid_grant') || errMsg.includes('Invalid Credentials') || errMsg.includes('Unauthenticated')) {
          return res.status(401).json({
            success: false,
            authRequired: true,
            error: "Sua autorização da conta Google expirou. Clique em 'Sheets' -> 'Conectar com Google' para renovar."
          });
        }
        return res.status(500).json({
          success: false,
          error: `Erro ao gravar no Google Sheets: ${sheetsApiErr?.message || 'Verifique se você tem permissão de edição na planilha.'}`
        });
      }
    }

    if (webAppError) {
      return res.status(400).json({
        success: false,
        authRequired: !accessToken,
        error: webAppError
      });
    }

    // 3. Fallback when neither accessToken nor webAppUrl was provided or valid
    return res.status(401).json({
      success: false,
      authRequired: true,
      message: `Salvo na nuvem do app (${itemRows.length} registros). Para gravar na planilha do Google Sheets, conecte sua conta Google ou configure a URL do Apps Script no botão 'Sheets'.`,
      updatedRows: itemRows.length
    });

  } catch (error: any) {
    console.error("Erro ao sincronizar com o Google Sheets:", error);
    return res.status(500).json({
      error: "Erro ao comunicar com o Google Sheets.",
      details: error.message || String(error)
    });
  }
});

// Endpoint: Append single or list of records to Google Sheets (only creates item rows)
app.post("/api/sheets/append", async (req, res) => {
  try {
    const { spreadsheetId, record, records, accessToken, sheetName = "Página1" } = req.body;
    const cleanId = extractCleanSpreadsheetId(spreadsheetId);
    if (!cleanId) {
      return res.status(400).json({ error: "spreadsheetId não informado." });
    }

    const sheets = getSheetsClient(accessToken);
    if (!sheets) {
      return res.status(401).json({ error: "Token de acesso do Google (OAuth) não fornecido." });
    }

    const itemsToAppend = record ? [record] : (records || []);
    if (itemsToAppend.length === 0) {
      return res.status(400).json({ error: "Nenhum registro para adicionar." });
    }

    const tabTitle = await resolveSheetTabTitle(sheets, cleanId, sheetName);
    const sheetPrefix = `'${tabTitle.replace(/'/g, "''")}'!`;

    let hasHeader = false;
    try {
      const getHead = await sheets.spreadsheets.values.get({
        spreadsheetId: cleanId,
        range: `${sheetPrefix}A1:L1`
      });
      if (getHead.data.values && getHead.data.values.length > 0 && getHead.data.values[0].length > 0) {
        hasHeader = true;
      }
    } catch {
      hasHeader = false;
    }

    const rows = itemsToAppend.map((rec: any) => buildSheetRowFromRecord(rec));
    const finalValues = !hasHeader ? [MMB_SHEETS_HEADERS, ...rows] : rows;

    await sheets.spreadsheets.values.append({
      spreadsheetId: cleanId,
      range: `${sheetPrefix}A:L`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: finalValues }
    });

    return res.json({
      success: true,
      message: `${rows.length} novo(s) item(ns) criado(s) nas colunas da planilha com sucesso!`,
      appendedCount: rows.length
    });

  } catch (error: any) {
    console.error("Erro ao anexar linha no Google Sheets:", error);
    return res.status(500).json({
      error: "Erro ao adicionar dados na planilha do Google Sheets.",
      details: error.message || String(error)
    });
  }
});

// Helper: Extract gid from spreadsheet URL (defaults to "0")
function extractGidFromUrl(url?: string): string {
  if (!url) return '0';
  const match = String(url).match(/[?&#]gid=([0-9]+)/);
  return match ? match[1] : '0';
}

// Helper: RFC-4180 CSV parser preserving multiline quoted fields
function parseCsvToMatrix(csvText: string): any[][] {
  const rows: any[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const cleanText = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\n') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else if (ch !== '\r') {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

// Endpoint: Read rows from Google Sheet (supports OAuth API v4, Apps Script WebApp, Public CSV Export, and Public GViz)
app.post("/api/sheets/read", async (req, res) => {
  try {
    const { spreadsheetId, spreadsheetUrl, accessToken, webAppUrl, sheetName = "Página1" } = req.body;
    const cleanId = extractCleanSpreadsheetId(spreadsheetId || spreadsheetUrl);
    const gid = extractGidFromUrl(spreadsheetUrl);
    if (!cleanId && !webAppUrl) {
      return res.status(400).json({ success: false, error: "spreadsheetId não informado." });
    }

    let rawMatrix: any[][] = [];
    let source = '';

    // 1. Priority 1: Official Google Sheets API v4 (when user has active OAuth token)
    if (accessToken && cleanId) {
      try {
        const sheets = getSheetsClient(accessToken);
        if (sheets) {
          const tabTitle = await resolveSheetTabTitle(sheets, cleanId, sheetName);
          const escapedTab = tabTitle.replace(/'/g, "''");
          const response = await sheets.spreadsheets.values.get({
            spreadsheetId: cleanId,
            range: `'${escapedTab}'!A1:L2000`,
            valueRenderOption: 'FORMATTED_VALUE'
          });
          if (Array.isArray(response.data.values) && response.data.values.length > 0) {
            rawMatrix = response.data.values;
            source = 'oauth';
          }
        }
      } catch (oauthErr: any) {
        const msg = String(oauthErr?.message || '');
        if (msg.includes('401') || msg.includes('invalid_grant') || msg.includes('Unauthenticated')) {
          console.warn('[Sheets Read OAuth] Token expirado, tentando WebApp/CSV...');
        } else {
          console.warn('[Sheets Read OAuth Warning]:', msg);
        }
      }
    }

    // 2. Priority 2: Google Apps Script WebApp (?action=read) - works 24/7 across iPhone/iPad/PC!
    let webAppWarning: string | undefined;
    if (rawMatrix.length === 0 && webAppUrl && webAppUrl.trim().startsWith("http")) {
      try {
        const cleanWebAppUrl = webAppUrl.trim();
        const readUrl = `${cleanWebAppUrl}${cleanWebAppUrl.includes('?') ? '&' : '?'}action=read&sheetName=${encodeURIComponent(sheetName)}`;
        const appRes = await fetch(readUrl, {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.timeout(15000)
        });
        const rawText = await appRes.text();
        let parsed: any = null;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          if (rawText.includes("<html") || rawText.includes("accounts.google.com") || rawText.includes("ServiceLogin")) {
            webAppWarning = "A URL do Apps Script pediu login Google. Reimplante como 'Quem pode acessar: Qualquer pessoa'.";
          } else {
            webAppWarning = `Resposta inesperada do Apps Script (HTTP ${appRes.status}).`;
          }
        }
        if (appRes.ok && parsed && parsed.status === "success" && Array.isArray(parsed.rows)) {
          rawMatrix = parsed.rows;
          source = 'webapp';
        } else if (parsed && parsed.status === "error") {
          webAppWarning = parsed.message || "Erro retornado pelo Apps Script.";
        }
      } catch (webAppReadErr: any) {
        webAppWarning = webAppReadErr?.name === 'TimeoutError'
          ? "O Apps Script demorou demais para responder."
          : (webAppReadErr?.message || "Falha ao conectar na URL do Apps Script.");
        console.warn("[Sheets Read WebApp Warning]:", webAppReadErr);
      }
    }

    // 3. Priority 3: Google Sheets CSV Export (preserves ALL rows and text-typed currency values like "R$ 4.400")
    if (rawMatrix.length === 0 && cleanId) {
      try {
        const csvUrl = `https://docs.google.com/spreadsheets/d/${cleanId}/export?format=csv&gid=${encodeURIComponent(gid)}`;
        const csvRes = await fetch(csvUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
        if (csvRes.ok) {
          const contentType = (csvRes.headers.get('content-type') || '').toLowerCase();
          const csvText = await csvRes.text();
          const looksLikeHtml = contentType.includes('text/html') || csvText.trim().startsWith('<');
          if (!looksLikeHtml && csvText.trim().length > 0) {
            const parsedMatrix = parseCsvToMatrix(csvText);
            if (parsedMatrix.length > 0) {
              rawMatrix = parsedMatrix;
              source = 'csv';
            }
          }
        }
      } catch (csvError) {
        console.warn("CSV read skipped or failed:", csvError);
      }
    }

    // 4. Priority 4: Public GViz endpoint fallback
    if (rawMatrix.length === 0 && cleanId) {
      try {
        const gvizUrl = `https://docs.google.com/spreadsheets/d/${cleanId}/gviz/tq?tqx=out:json&gid=${encodeURIComponent(gid)}`;
        const gvizRes = await fetch(gvizUrl, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
        if (gvizRes.ok) {
          const text = await gvizRes.text();
          if (text.includes("google.visualization.Query.setResponse")) {
            const jsonStr = text
              .replace("/*O_o*/", "")
              .replace("google.visualization.Query.setResponse(", "")
              .slice(0, -2);
            const json = JSON.parse(jsonStr);
            const cols = json.table?.cols || [];
            const gvizRows = json.table?.rows || [];
            const headerRow = cols.map((c: any) => c?.label || '');
            const bodyRows = gvizRows.map((r: any) => {
              const rowArr: any[] = [];
              for (let col = 0; col < Math.max(12, cols.length); col++) {
                if (!r.c || !r.c[col]) {
                  rowArr.push('');
                } else {
                  rowArr.push(r.c[col].f !== undefined && r.c[col].f !== null ? r.c[col].f : (r.c[col].v ?? ''));
                }
              }
              return rowArr;
            });
            rawMatrix = [headerRow, ...bodyRows];
            source = 'gviz';
          }
        }
      } catch (gvizError) {
        console.warn("GViz read skipped or failed:", gvizError);
      }
    }

    if (rawMatrix.length === 0) {
      return res.json({
        success: false,
        authRequired: !accessToken && !webAppUrl,
        webAppWarning,
        rows: [],
        records: [],
        count: 0,
        message: webAppWarning || "Não foi possível ler a planilha automaticamente. Conecte sua conta Google ou configure a URL do Apps Script no botão 'Sheets'."
      });
    }

    return res.json({
      success: true,
      source,
      webAppWarning,
      rows: rawMatrix,
      count: Math.max(0, rawMatrix.length - 1),
      message: `Planilha lida com sucesso via ${source === 'oauth' ? 'Google API' : source === 'webapp' ? 'Apps Script' : 'Planilha Google'}.`
    });

  } catch (error: any) {
    console.error("Erro ao ler Google Sheets:", error);
    return res.status(500).json({
      success: false,
      error: "Erro ao ler a planilha do Google Sheets.",
      details: error.message || String(error)
    });
  }
});

// Endpoint: Test Google Apps Script WebApp URL health & permissions (read-only check)
app.post("/api/sheets/test-webapp", async (req, res) => {
  try {
    const { webAppUrl, sheetName = "Página1" } = req.body || {};
    const cleanUrl = String(webAppUrl || '').trim();
    if (!cleanUrl || !cleanUrl.startsWith("http")) {
      return res.status(400).json({
        success: false,
        error: "Cole a URL completa do Apps Script (terminada em /exec)."
      });
    }
    if (!cleanUrl.includes("script.google.com")) {
      return res.status(400).json({
        success: false,
        error: "Esta não parece ser uma URL válida do Google Apps Script (script.google.com/macros/s/.../exec)."
      });
    }
    if (!cleanUrl.includes("/exec")) {
      return res.status(400).json({
        success: false,
        error: "Use a URL da implantação final (terminada em /exec), e não o link de teste (/dev) ou do editor."
      });
    }

    const testUrl = `${cleanUrl}${cleanUrl.includes('?') ? '&' : '?'}action=read&sheetName=${encodeURIComponent(sheetName)}`;
    const appRes = await fetch(testUrl, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(15000)
    });
    const rawText = await appRes.text();

    let parsed: any = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (rawText.includes("<html") || rawText.includes("accounts.google.com") || rawText.includes("ServiceLogin")) {
        return res.status(400).json({
          success: false,
          error: "A URL pediu login do Google. No Apps Script, clique em 'Implantar > Gerenciar implantações > Editar', mude 'Quem pode acessar' para 'Qualquer pessoa' e implante uma nova versão."
        });
      }
      return res.status(400).json({
        success: false,
        error: `Resposta inesperada (HTTP ${appRes.status}). Confira se o código do Apps Script foi colado corretamente e reimplantado.`
      });
    }

    if (appRes.ok && parsed?.status === "success") {
      const rowCount = Array.isArray(parsed.rows) ? Math.max(0, parsed.rows.length - 1) : 0;
      return res.json({
        success: true,
        sheetName: parsed.sheetName || sheetName,
        rowCount,
        message: `Apps Script conectado! Aba "${parsed.sheetName || sheetName}" com ${rowCount} linha(s) pronta para leitura e gravação automática.`
      });
    }

    return res.status(400).json({
      success: false,
      error: parsed?.message || `Apps Script retornou erro (HTTP ${appRes.status}).`
    });
  } catch (err: any) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return res.status(502).json({
      success: false,
      error: isTimeout
        ? "Tempo esgotado ao testar o Apps Script (mais de 15s). Tente novamente."
        : `Falha ao conectar no Apps Script: ${err?.message || 'verifique a URL.'}`
    });
  }
});

async function startServer() {
  // Static public assets
  app.use(express.static(path.join(process.cwd(), "public")));

  // Vite middleware for development or static serving for production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Servidor rodando com sucesso em http://localhost:${PORT}`);
  });
}

startServer();
