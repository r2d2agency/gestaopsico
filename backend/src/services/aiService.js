/**
 * Tudo o que o sistema usa de IA passa por aqui: qual chave usar, qual modelo e
 * como chamar cada provedor.
 *
 * Ordem da chave: a da clínica, a pessoal e, por último, a da plataforma. Com
 * chave própria, a clínica usa sempre a dela, seja qual for o modelo pedido.
 */
const crypto = require('crypto');
const prisma = require('../db');

const MODELS = {
  openai: process.env.OPENAI_MODEL || 'gpt-6-luna',
  claude: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-6',
  gemini: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
};
const TRANSCRIPTION_MODEL = process.env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-transcribe';
const LABELS = { openai: 'OpenAI', claude: 'Claude', gemini: 'Gemini' };
// Os modelos atuais "pensam" antes de responder, e isso conta neste limite.
const MAX_TOKENS = 8000;
const TIMEOUT_MS = 120000;
const ENCRYPTED = 'enc:v1:';

/** Erro com mensagem que pode ser mostrada a quem está usando. */
class AiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function cipherKey() {
  const { JWT_SECRET } = require('../middleware/auth');
  return crypto.createHash('sha256').update(`ai-provider-key:${JWT_SECRET}`).digest();
}

function encryptKey(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ENCRYPTED + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** Devolve a chave aberta, ou null se o JWT_SECRET mudou e ela não abre mais. */
function decryptKey(stored) {
  if (!stored?.startsWith(ENCRYPTED)) return stored || null;
  try {
    const raw = Buffer.from(stored.slice(ENCRYPTED.length), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', cipherKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function maskKey(stored) {
  const key = decryptKey(stored);
  return key ? `${key.slice(0, 3)}...${key.slice(-4)}` : null;
}

/** Filtro da chave da clínica. As pessoais guardam também o dono em `userId`. */
const clinicKeyWhere = (organizationId) => ({ organizationId, userId: null, isGlobal: false });

/** Chaves que a pessoa pode usar, já na ordem de preferência. */
async function availableKeys(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { organizationId: true } });
  const keys = await prisma.aiProviderKey.findMany({
    where: { OR: [{ userId }, { isGlobal: true }, ...(user?.organizationId ? [clinicKeyWhere(user.organizationId)] : [])] },
    orderBy: { createdAt: 'desc' },
  });
  const source = (k) => (k.isGlobal ? 'global' : k.userId ? 'personal' : 'clinic');
  return ['clinic', 'personal', 'global'].flatMap((wanted) => keys
    .filter((k) => source(k) === wanted)
    .map((k) => ({ provider: k.provider, source: wanted, apiKey: decryptKey(k.apiKey) })))
    .filter((k) => k.apiKey);
}

/** Chave para conversar com a IA. `provider` é só preferência: sem ele, serve outro. */
async function findAiKey(userId, provider) {
  const keys = await availableKeys(userId);
  if (keys[0]?.source === 'clinic') return keys[0];
  return keys.find((k) => k.provider === provider) || keys[0] || null;
}

async function requireAiKey(userId, provider) {
  const key = await findAiKey(userId, provider);
  if (!key) throw new AiError('A IA ainda não está ligada. O dono da clínica cadastra a chave da OpenAI em Clínica → Inteligência artificial.', 400);
  return key;
}

/** A transcrição de áudio só existe na OpenAI. */
async function requireTranscriptionKey(userId) {
  const key = (await availableKeys(userId)).find((k) => k.provider === 'openai');
  if (!key) throw new AiError('A transcrição precisa de uma chave da OpenAI. O dono da clínica cadastra em Clínica → Inteligência artificial.', 400);
  return key;
}

function providerError(provider, status, data, source) {
  const label = LABELS[provider] || provider;
  const owner = source === 'clinic' ? ' da clínica' : '';
  const code = data?.error?.code || data?.error?.type || '';
  console.error(`[ia] ${provider} respondeu ${status}: ${code} ${String(data?.error?.message || '').slice(0, 300)}`);
  if (status === 401) return new AiError(`A chave${owner} da ${label} foi recusada. Confira em Clínica → Inteligência artificial.`);
  if (['insufficient_quota', 'billing_hard_limit_reached', 'billing_not_active'].includes(code)) {
    return new AiError(`A conta${owner} na ${label} está sem crédito. Coloque crédito em platform.openai.com e tente de novo.`);
  }
  if (status === 429) return new AiError(`A ${label} está recebendo pedidos demais. Tente de novo em um minuto.`);
  if (status === 403 || status === 404) return new AiError(`Esta chave da ${label} não tem acesso ao modelo usado pelo sistema.`);
  return new AiError(`A ${label} não conseguiu responder agora. Tente de novo em instantes.`);
}

/** Chama a IA e devolve o texto. `json` pede a resposta em JSON. */
async function callAi(key, messages, { json = false, maxTokens = MAX_TOKENS } = {}) {
  const { provider, apiKey } = key;
  const model = MODELS[provider];
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const talk = messages.filter((m) => m.role !== 'system');
  let url; let headers; let body;

  if (provider === 'openai') {
    url = 'https://api.openai.com/v1/chat/completions';
    headers = { Authorization: `Bearer ${apiKey}` };
    body = {
      model, messages, max_completion_tokens: maxTokens, reasoning_effort: 'low',
      store: false, // dados de saúde: não guardar a conversa na conta da OpenAI
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    };
  } else if (provider === 'claude') {
    url = 'https://api.anthropic.com/v1/messages';
    headers = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
    body = { model, max_tokens: maxTokens, system, messages: talk };
  } else {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    headers = { 'x-goog-api-key': apiKey };
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: talk.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
    };
  }

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error(`[ia] falha ao chamar ${provider}: ${err.message}`);
    throw new AiError(`Não foi possível falar com a ${LABELS[provider] || provider}. Tente de novo em instantes.`);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(provider, response.status, data, key.source);

  const text = provider === 'openai' ? data.choices?.[0]?.message?.content
    : provider === 'claude' ? (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('')
      : (data.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
  if (!text) throw new AiError('A IA não devolveu resposta. Tente de novo.');
  return text;
}

/** Lê o JSON da resposta mesmo quando vem cercado de texto; null se não houver. */
function parseAiJson(text) {
  try {
    return JSON.parse(String(text).match(/\{[\s\S]*\}/)[0]);
  } catch {
    return null;
  }
}

/** Confere a chave na OpenAI sem gastar crédito. */
async function checkOpenAiKey(apiKey) {
  let response;
  try {
    response = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new AiError('Não foi possível conferir a chave na OpenAI agora. Tente de novo em instantes.');
  }
  // Chave restrita responde 403 nesta consulta e mesmo assim pode servir.
  if (response.status === 401) throw new AiError('A OpenAI recusou esta chave. Copie de novo em platform.openai.com e tente outra vez.', 400);
  if (response.status >= 500) throw new AiError('A OpenAI está fora do ar. Tente de novo em instantes.');
}

/** Responde o erro da IA em linguagem de quem usa. */
function sendAiError(res, err, fallback) {
  if (err instanceof AiError) return res.status(err.status).json({ error: err.message });
  console.error(`${fallback}:`, err);
  return res.status(500).json({ error: fallback });
}

module.exports = {
  AiError,
  TRANSCRIPTION_MODEL,
  availableKeys,
  callAi,
  checkOpenAiKey,
  clinicKeyWhere,
  decryptKey,
  encryptKey,
  findAiKey,
  maskKey,
  parseAiJson,
  requireAiKey,
  requireTranscriptionKey,
  sendAiError,
};
