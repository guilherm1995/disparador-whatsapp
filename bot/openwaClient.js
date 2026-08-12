const BASE_URL = (process.env.OPENWA_BASE_URL || 'http://localhost:2785').replace(/\/+$/, '');
const API_KEY = process.env.OPENWA_API_KEY;
const SESSION_NAME = process.env.OPENWA_SESSION_NAME || 'bot-disparador';

if (!API_KEY) {
  throw new Error('OPENWA_API_KEY não definida (veja bot/.env).');
}

async function apiRequest(method, caminho, corpo) {
  const resp = await fetch(`${BASE_URL}${caminho}`, {
    method,
    headers: {
      'X-API-Key': API_KEY,
      'Content-Type': 'application/json',
    },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });

  if (!resp.ok) {
    const texto = await resp.text().catch(() => '');
    throw new Error(`OpenWA ${method} ${caminho} -> HTTP ${resp.status}: ${texto}`);
  }
  if (resp.status === 204) return null;
  const contentType = resp.headers.get('content-type') || '';
  return contentType.includes('application/json') ? resp.json() : null;
}

let sessaoCache = null;

// Resolve a sessão pelo nome configurado (mais robusto que fixar o UUID no
// código, já que o id muda se a sessão for recriada no dashboard).
async function obterSessao({ forcarAtualizacao = false } = {}) {
  if (sessaoCache && !forcarAtualizacao) return sessaoCache;
  const sessoes = await apiRequest('GET', '/api/sessions');
  const sessao = sessoes.find((s) => s.name === SESSION_NAME);
  if (!sessao) {
    throw new Error(
      `Sessão "${SESSION_NAME}" não encontrada no OpenWA. Crie-a no dashboard (${BASE_URL}) antes de iniciar o bot.`
    );
  }
  sessaoCache = sessao;
  return sessao;
}

function paraChatId(numero) {
  return `${(numero || '').replace(/\D/g, '')}@c.us`;
}

function numeroDoChatId(chatId) {
  return (chatId || '').split('@')[0].replace(/\D/g, '');
}

async function enviarTexto(chatId, texto) {
  const sessao = await obterSessao();
  return apiRequest('POST', `/api/sessions/${sessao.id}/messages/send-text`, {
    chatId,
    text: texto,
  });
}

async function definirDigitando(chatId, estado) {
  const sessao = await obterSessao();
  return apiRequest('POST', `/api/sessions/${sessao.id}/chats/typing`, {
    chatId,
    state: estado,
  });
}

async function listarWebhooks() {
  const sessao = await obterSessao();
  return apiRequest('GET', `/api/sessions/${sessao.id}/webhooks`);
}

async function criarWebhook({ url, secret, events }) {
  const sessao = await obterSessao();
  return apiRequest('POST', `/api/sessions/${sessao.id}/webhooks`, {
    url,
    secret,
    events,
    retryCount: 3,
  });
}

async function atualizarWebhook(id, { secret, events, active = true }) {
  const sessao = await obterSessao();
  return apiRequest('PUT', `/api/sessions/${sessao.id}/webhooks/${id}`, {
    secret,
    events,
    active,
  });
}

// Cria (ou atualiza, se já existir uma com a mesma URL) o webhook que este
// bot usa para receber mensagens recebidas/enviadas da sessão.
async function garantirWebhook({ url, secret, events }) {
  const existentes = await listarWebhooks();
  const existente = existentes.find((w) => w.url === url);
  if (existente) {
    await atualizarWebhook(existente.id, { secret, events, active: true });
    return existente.id;
  }
  const criado = await criarWebhook({ url, secret, events });
  return criado.id;
}

module.exports = {
  obterSessao,
  paraChatId,
  numeroDoChatId,
  enviarTexto,
  definirDigitando,
  garantirWebhook,
};
