try {
  process.loadEnvFile();
} catch (e) {
  // .env ausente: segue com variáveis de ambiente já definidas no processo.
}

const fs = require('fs');
const path = require('path');
const openwa = require('./openwaClient');
const { iniciarServidorWebhook } = require('./webhookServer');

// ---------- Caminhos ----------
const CONFIG_PATH = path.join(__dirname, 'config.json');
const CLIENTES_PATH = path.join(__dirname, 'clientes.csv');
const RESULTADOS_JSON = path.join(__dirname, 'resultados.json');
const RESULTADOS_CSV = path.join(__dirname, 'resultados.csv');
const STATUS_PATH = path.join(__dirname, 'status.json');
const FLAG_PARADA_PATH = path.join(__dirname, 'stop.flag');

// ---------- Integração Google Forms (embutida no código) ----------
// Mapeamento fixo dos IDs de entrada do formulário. Não é mais editável pelo painel.
const GOOGLE_FORMS_CONFIG = {
  formId: 'SEU_ID_DO_FORMULARIO_GOOGLE',
  entryOperador: 'entry.1637950471',
  entryOrdemServico: 'entry.6840326',
  entryDataYear: 'entry.360433245_year',
  entryDataMonth: 'entry.360433245_month',
  entryDataDay: 'entry.360433245_day',
  entryStatus: 'entry.1408099740',
  statusLabels: {
    confirmado: 'CONFIRMADO',
    cancelado: 'CANCELAR',
    reagendar: 'REAGENDAMENTO',
  },
};

// ---------- Classificação por similaridade semântica (Ollama + bge-m3) ----------
// Usada como segunda tentativa de classificação quando a resposta do
// cliente não bate com nenhuma das palavras-chave configuradas no painel.
// Requer o Ollama instalado e rodando localmente (https://ollama.com) com
// o modelo já baixado: `ollama pull bge-m3`.
const OLLAMA_CONFIG = {
  host: process.env.OLLAMA_HOST || 'http://127.0.0.1:11434',
  modeloEmbedding: process.env.OLLAMA_EMBED_MODEL || 'bge-m3',
  timeoutMs: 30000,
};

// Frases de exemplo por categoria. Quanto mais variadas (gírias, erros de
// digitação comuns, jeitos diferentes de falar a mesma coisa), melhor a IA
// vai reconhecer respostas fora do script. Pode editar/ampliar livremente.
const EXEMPLOS_CLASSIFICACAO = {
  confirmado: [
    'sim, confirmo',
    'pode vir, vou estar em casa',
    'combinado, aguardo o técnico',
    'tudo certo, confirmado',
    'positivo, estarei no local',
    'ok pode marcar',
    'beleza, confirmado sim',
    'consigo sim, pode vir',
    'certo, vou estar aqui esperando',
  ],
  reagendar: [
    'não vai dar nesse dia, dá pra mudar?',
    'preciso remarcar para outro dia',
    'esse horário não vai funcionar pra mim',
    'pode ser outro dia? hoje não posso',
    'vou estar viajando, deixa pra outro dia',
    'não vou conseguir estar em casa nesse dia',
    'da pra trocar a data',
  ],
  cancelar: [
    'quero cancelar o serviço',
    'não preciso mais, pode cancelar',
    'desisti, não vou mais querer',
    'não tenho mais interesse, cancela por favor',
    'mudei de ideia, não quero mais',
  ],
};

let embeddingsExemplosCache = null;

async function obterEmbedding(texto, modelo) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OLLAMA_CONFIG.timeoutMs);
  try {
    const resp = await fetch(`${OLLAMA_CONFIG.host}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ model: modelo || OLLAMA_CONFIG.modeloEmbedding, input: texto }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return data?.embeddings?.[0] || null;
  } catch (err) {
    console.log(`⚠️  Ollama/${modelo || OLLAMA_CONFIG.modeloEmbedding} indisponível ou com erro: ${err.message}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function similaridadeCosseno(a, b) {
  let produto = 0;
  let normaA = 0;
  let normaB = 0;
  for (let i = 0; i < a.length; i++) {
    produto += a[i] * b[i];
    normaA += a[i] * a[i];
    normaB += b[i] * b[i];
  }
  return produto / (Math.sqrt(normaA) * Math.sqrt(normaB));
}

// Calcula (e mantém em cache em memória) o embedding de cada frase de
// exemplo, para não recalcular a cada mensagem recebida.
async function prepararEmbeddingsExemplos(modelo) {
  if (embeddingsExemplosCache) return embeddingsExemplosCache;
  const cache = {};
  for (const [categoria, frases] of Object.entries(EXEMPLOS_CLASSIFICACAO)) {
    const vetores = [];
    for (const frase of frases) {
      const emb = await obterEmbedding(frase, modelo);
      if (emb) vetores.push(emb);
    }
    cache[categoria] = vetores;
  }
  embeddingsExemplosCache = cache;
  return cache;
}

// Limiar mínimo de similaridade para aceitar a classificação (0 a 1).
// Mais alto = mais rigoroso (menos falsos positivos, mais "sem_classificar").
const LIMIAR_SIMILARIDADE = 0.55;

async function classificarRespostaEmbedding(texto, modelo) {
  const embTexto = await obterEmbedding(texto, modelo);
  if (!embTexto) return null;

  const exemplos = await prepararEmbeddingsExemplos(modelo);
  let melhorCategoria = null;
  let melhorScore = -1;

  for (const [categoria, vetores] of Object.entries(exemplos)) {
    for (const vetorExemplo of vetores) {
      const score = similaridadeCosseno(embTexto, vetorExemplo);
      if (score > melhorScore) {
        melhorScore = score;
        melhorCategoria = categoria;
      }
    }
  }

  if (melhorCategoria && melhorScore >= LIMIAR_SIMILARIDADE) {
    return melhorCategoria === 'confirmado' ? 'confirmado' : melhorCategoria;
  }
  return null;
}

// A localização é sempre solicitada após a confirmação positiva.
const SOLICITAR_LOCALIZACAO = true;

// Tutorial enviado se o cliente não conseguir mandar a localização.
const MENSAGEM_TUTORIAL_LOCALIZACAO =
  'Para enviar a sua localização aqui pelo WhatsApp, é bem simples:\n' +
  '1️⃣ Toque no ícone do Clipe de papel 📎 (ou no botão ➕ se for iPhone).\n' +
  '2️⃣ Escolha a opção Localização 📍.\n' +
  '3️⃣ Espere alguns segundos para o mapa carregar a sua posição.\n' +
  '4️⃣ Toque em "Enviar sua localização atual".';

// 20 variações da mensagem de confirmação, usadas em rodízio para reduzir
// o risco de bloqueio e para não soar como uma mensagem automática/robótica.
// Variáveis disponíveis: {NOME} {DATA} {TURNO}
const MENSAGENS_CONFIRMACAO = [
  'Olá, {NOME}! Bom dia. Aqui é da Provedora Fibra. Seu atendimento está agendado para {DATA}, no período da {TURNO}. Podemos confirmar?',
  'Bom dia, {NOME}! Falo da Provedora Fibra. Entro em contato para confirmar sua visita técnica no dia {DATA}, na parte da {TURNO}. Confirma o agendamento?',
  'Oi, {NOME}! Bom dia. Sou da equipe Provedora Fibra e gostaria de confirmar seu atendimento para {DATA} ({TURNO}). Tudo certo para receber nossa equipe?',
  'Olá, bom dia, {NOME}. Aqui é da Provedora Fibra. Passando para confirmar se está tudo ok para o seu atendimento em {DATA}, no período da {TURNO}.',
  '{NOME}, bom dia! Aqui é do suporte da Provedora Fibra. Gostaria de validar o agendamento do seu atendimento para o dia {DATA}, período da {TURNO}. Pode me dar um "ok"?',
  'Bom dia, {NOME}! Tudo bem? Somos da Provedora Fibra e queremos confirmar a visita da nossa equipe para {DATA}, no turno da {TURNO}. Podemos manter?',
  'Olá, {NOME}! Bom dia. Entramos em contato da Provedora Fibra para confirmar sua agenda conosco: dia {DATA}, na {TURNO}. Aguardo sua confirmação!',
  'Bom dia, {NOME}. Fala da Provedora Fibra! O seu atendimento técnico está marcado para {DATA} no período da {TURNO}. Você confirma a disponibilidade?',
  'Oi, {NOME}, bom dia! Da Provedora Fibra aqui. Só para não esquecer: temos um atendimento agendado para {DATA}, período da {TURNO}. Confirma?',
  'Bom dia! Tudo bem, {NOME}? É da Provedora Fibra. Gostaria de saber se podemos confirmar a visita técnica para {DATA}, no período da {TURNO}.',
  'Olá, {NOME}! Bom dia. Represento a Provedora Fibra e estou entrando em contato para confirmar o serviço agendado para {DATA} ({TURNO}). Podemos seguir com o agendamento?',
  '{NOME}, bom dia. Aqui é a equipe de agendamento da Provedora Fibra. Confirma o atendimento marcado para o dia {DATA}, durante a {TURNO}?',
  'Bom dia, {NOME}. Aqui é da Provedora Fibra. Para garantirmos o seu atendimento, peço que confirme a visita agendada para {DATA}, no período da {TURNO}.',
  'Olá, {NOME}, bom dia! Entro em contato pela Provedora Fibra para checar se está tudo certo para o seu atendimento em {DATA}, no período da {TURNO}.',
  'Bom dia, {NOME}! Falo da Provedora Fibra. Gostaria de garantir o seu horário agendado para {DATA}, na {TURNO}. Pode me confirmar se haverá um responsável no local maior de 18 anos?',
  'Olá, {NOME}! Bom dia. Falo da Provedora Fibra. Passando rapidinho para confirmar o seu agendamento do dia {DATA}, turno da {TURNO}. Você vai estar no local?',
  'Oi, {NOME}! Bom dia. Somos da Provedora Fibra e seu atendimento está na nossa rota para {DATA} ({TURNO}). Posso confirmar a ida do técnico?',
  '{NOME}, excelente dia! Aqui é da Provedora Fibra. Nosso técnico tem uma visita marcada com você para {DATA}, no turno da {TURNO}. Podemos confirmar?',
  'Olá, {NOME}! Bom dia. É da central da Provedora Fibra. Estou confirmando a agenda de {DATA} no período da {TURNO} para o seu atendimento. Posso dar o ok por aqui?',
  'Bom dia, {NOME}! Tudo bem? Equipe Provedora Fibra falando. Aguardamos sua confirmação para liberar o atendimento do dia {DATA}, na parte da {TURNO}. Tudo certo?',
];

// Saudações usadas para "abrir" a conversa antes de enviar a mensagem de
// confirmação em si, simulando o início natural de uma conversa humana.
const SAUDACOES_INICIAIS = [
  'Bom dia, tudo bom?',
  'Olá, boa tarde!',
  'Oi!',
  'Olá!',
  'Oi, tudo bem?',
  'Oi, falo da Provedora Fibra!',
  'Oi, bom dia!',
];

function saudacaoAleatoria() {
  return SAUDACOES_INICIAIS[Math.floor(Math.random() * SAUDACOES_INICIAIS.length)];
}

// Tempo de espera após a sessão do OpenWA estar pronta antes de começar a
// disparar as mensagens da fila. Evita que o bot pareça "robótico" disparando
// mensagens no instante exato em que conecta. Configurável via painel
// (chave "esperaInicialMinutos" no config.json); padrão de 10 minutos.
function obterEsperaInicialMs(config) {
  const minutos = Number(config?.esperaInicialMinutos);
  const minutosValidos = Number.isFinite(minutos) && minutos >= 0 ? minutos : 10;
  return minutosValidos * 60000;
}

// ---------- Funções utilitárias ----------

function normalizar(texto) {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

function parseLinhaCsv(linha) {
  const campos = [];
  let atual = '';
  let dentroDeAspas = false;

  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (dentroDeAspas) {
      if (ch === '"') {
        if (linha[i + 1] === '"') {
          atual += '"';
          i++;
        } else {
          dentroDeAspas = false;
        }
      } else {
        atual += ch;
      }
    } else if (ch === '"') {
      dentroDeAspas = true;
    } else if (ch === ',') {
      campos.push(atual);
      atual = '';
    } else {
      atual += ch;
    }
  }
  campos.push(atual);
  return campos.map((c) => c.trim());
}

function carregarConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
}

function carregarClientes() {
  const conteudo = fs.readFileSync(CLIENTES_PATH, 'utf-8').trim();
  const linhas = conteudo.split('\n').slice(1);
  return linhas
    .filter((l) => l.trim().length > 0)
    .map((linha) => {
      const [nome, numero, data, janela, endereco, ordemServico, operador] =
        parseLinhaCsv(linha);
      return {
        nome,
        numero: (numero || '').replace(/\D/g, ''),
        data,
        janela,
        endereco,
        ordemServico: ordemServico || '',
        operador: operador || '',
      };
    });
}

function carregarResultados() {
  if (fs.existsSync(RESULTADOS_JSON)) {
    return JSON.parse(fs.readFileSync(RESULTADOS_JSON, 'utf-8'));
  }
  return {};
}

function salvarResultados(resultados) {
  fs.writeFileSync(RESULTADOS_JSON, JSON.stringify(resultados, null, 2));

  const header =
    'nome,numero,ordem_servico,status,data,janela,enviado_em,resposta,resposta_em,motivo_cancelamento,localizacao,forms_status\n';
  const linhas = Object.values(resultados).map((r) =>
    [
      r.nome,
      r.numero,
      r.ordemServico || '',
      r.status,
      r.data || '',
      r.janela || '',
      r.enviadoEm || '',
      (r.respostaTexto || '').replace(/[\r\n,]/g, ' '),
      r.respostaEm || '',
      (r.motivoCancelamento || '').replace(/[\r\n,]/g, ' '),
      r.localizacao ? `${r.localizacao.lat},${r.localizacao.lng}` : '',
      r.formsStatus || '',
    ].join(',')
  );
  fs.writeFileSync(RESULTADOS_CSV, header + linhas.join('\n') + '\n');
}

function salvarStatus(status) {
  fs.writeFileSync(STATUS_PATH, JSON.stringify(status, null, 2));
}

// Mensagem enviada quando o cliente manda uma nota de voz, já que o bot
// não processa áudio (evita ficar "travado" esperando uma resposta que
// nunca vai vir como texto).
const MENSAGEM_NAO_ENTENDE_AUDIO =
  'Infelizmente não consigo escutar áudios por aqui 🙏 Pode me responder por texto, por favor?';

function montarMensagem(template, cliente) {
  return template
    .replace(/{nome}/gi, cliente.nome)
    .replace(/{data}/gi, cliente.data || '')
    .replace(/{turno}/gi, cliente.janela || '')
    .replace(/{janela}/gi, cliente.janela || '')
    .replace(/{endereco}/gi, cliente.endereco || '');
}

function classificarPorPalavraChave(texto, config) {
  const t = normalizar(texto);
  const cancelaMatch = config.palavrasCancelar.some((p) =>
    t.includes(normalizar(p))
  );
  const reagendaMatch = config.palavrasReagendar.some((p) =>
    t.includes(normalizar(p))
  );
  const confirmaMatch = config.palavrasConfirmar.some((p) =>
    t.includes(normalizar(p))
  );

  if (cancelaMatch) return 'cancelar';
  if (reagendaMatch) return 'reagendar';
  if (confirmaMatch) return 'confirmado';
  return null;
}

// Agora assíncrona: primeiro tenta o caminho rápido por palavra-chave
// (não depende de nada externo). Só recorre à IA local (Ollama/DeepSeek)
// quando nada bateu e "usarIA" estiver habilitado no config.json.
async function classificarResposta(texto, config) {
  const viaPalavraChave = classificarPorPalavraChave(texto, config);
  if (viaPalavraChave) return viaPalavraChave;

  if (config.usarIA) {
    const viaEmbedding = await classificarRespostaEmbedding(texto, config.modeloIA);
    if (viaEmbedding) {
      console.log(`🤖 Classificado via embeddings (bge-m3): "${texto}" -> ${viaEmbedding}`);
      return viaEmbedding;
    }
  }

  return null;
}

function contemLinkGoogleMaps(texto) {
  return /(https?:\/\/)?(www\.)?(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|maps\.google\.[a-z.]+|google\.[a-z.]+\/maps)/i.test(
    texto || ''
  );
}

function extrairUrl(texto) {
  const m = (texto || '').match(/https?:\/\/\S+/i);
  return m ? m[0] : null;
}

async function extrairCoordenadasDeLink(urlOriginal) {
  let urlFinal = urlOriginal;
  try {
    const resp = await fetch(urlOriginal, { redirect: 'follow' });
    if (resp?.url) urlFinal = resp.url;
  } catch (e) {
    // ignora
  }

  const padroes = [
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/,
    /[?&]ll=(-?\d+\.\d+),(-?\d+\.\d+)/,
  ];

  for (const regex of padroes) {
    const m = urlFinal.match(regex);
    if (m) {
      return { lat: parseFloat(m[1]), lng: parseFloat(m[2]), urlFinal };
    }
  }
  return null;
}

function formatarDataParaForms(dataStr) {
  const m = (dataStr || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  return { day: m[1], month: m[2], year: m[3] };
}

async function enviarParaGoogleForms(cliente, statusInterno, config) {
  const gf = GOOGLE_FORMS_CONFIG;
  const statusLabel = gf.statusLabels?.[statusInterno];
  if (!statusLabel) {
    console.log(`ℹ️  Status "${statusInterno}" sem rótulo mapeado para o Forms.`);
    return { ok: false, motivo: 'status_sem_rotulo' };
  }

  const params = new URLSearchParams();
  const operador = config.operadorPadrao || '';
  if (gf.entryOperador && operador) params.append(gf.entryOperador, operador);
  if (gf.entryOrdemServico) params.append(gf.entryOrdemServico, cliente.ordemServico || '');
  if (gf.entryStatus) params.append(gf.entryStatus, statusLabel);

  const dataPartes = formatarDataParaForms(cliente.data);
  if (dataPartes && gf.entryDataYear && gf.entryDataMonth && gf.entryDataDay) {
    params.append(gf.entryDataYear, dataPartes.year);
    params.append(gf.entryDataMonth, dataPartes.month);
    params.append(gf.entryDataDay, dataPartes.day);
  }

  const url = `https://docs.google.com/forms/d/e/${gf.formId}/formResponse`;

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (resp.ok) {
      console.log(`📝 Confirmação de ${cliente.nome} registrada no Google Forms (${statusLabel}).`);
      return { ok: true };
    }
    console.log(`⚠️  Google Forms respondeu status ${resp.status} ao registrar ${cliente.nome}.`);
    return { ok: false, motivo: `http_${resp.status}` };
  } catch (err) {
    console.log(`❌ Falha ao registrar ${cliente.nome} no Google Forms: ${err.message}`);
    return { ok: false, motivo: err.message };
  }
}

function randomEntre(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function dormir(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function chaveComparavel(numero) {
  return (numero || '').replace(/\D/g, '').slice(-8);
}

function construirIndicePorSufixo(resultados) {
  const indice = {};
  for (const num in resultados) {
    indice[chaveComparavel(num)] = num;
  }
  return indice;
}

function gerarResumo(resultados) {
  const lista = Object.values(resultados);
  const confirmados = lista.filter((r) => r.status === 'confirmado');
  const reagendar = lista.filter((r) => r.status === 'reagendar');
  const cancelados = lista.filter((r) => r.status === 'cancelado');
  const aguardandoMotivo = lista.filter(
    (r) => r.status === 'aguardando_motivo_cancelamento'
  );
  const semResposta = lista.filter((r) => r.status === 'enviado');
  const naoClassificado = lista.filter((r) => r.status === 'sem_classificar');
  const pendentes = lista.filter((r) => r.status === 'aguardando_envio');

  let texto = `📋 *Relatório de Confirmação de Agenda*\n\n`;

  texto += `✅ Confirmados (${confirmados.length}):\n`;
  texto += confirmados.length
    ? confirmados
        .map(
          (r) =>
            `- ${r.nome} (${r.data} ${r.janela})${
              r.localizacao ? ' 📍' : ''
            }`
        )
        .join('\n')
    : '- nenhum';

  texto += `\n\n🔁 Pediram para reagendar (${reagendar.length}):\n`;
  texto += reagendar.length
    ? reagendar.map((r) => `- ${r.nome}`).join('\n')
    : '- nenhum';

  texto += `\n\n❌ Cancelados (${cancelados.length}):\n`;
  texto += cancelados.length
    ? cancelados
        .map(
          (r) =>
            `- ${r.nome} | motivo: ${r.motivoCancelamento || 'não informado'}`
        )
        .join('\n')
    : '- nenhum';

  if (aguardandoMotivo.length) {
    texto += `\n\n⏳ Pediram cancelamento, aguardando motivo (${aguardandoMotivo.length}):\n`;
    texto += aguardandoMotivo.map((r) => `- ${r.nome}`).join('\n');
  }

  texto += `\n\n⏳ Enviado, sem resposta ainda (${semResposta.length}):\n`;
  texto += semResposta.length
    ? semResposta.map((r) => `- ${r.nome}`).join('\n')
    : '- nenhum';

  if (naoClassificado.length) {
    texto += `\n\n❓ Respondeu algo que não entendi (${naoClassificado.length}):\n`;
    texto += naoClassificado
      .map((r) => `- ${r.nome}: "${r.respostaTexto}"`)
      .join('\n');
  }

  if (pendentes.length) {
    texto += `\n\n📤 Ainda não enviado (${pendentes.length}):\n`;
    texto += pendentes.map((r) => `- ${r.nome}`).join('\n');
  }

  return texto;
}

// ---------- Recebimento de mensagens (via webhook do OpenWA) ----------

// Processa um único evento `message.received` / `message.sent` vindo do
// webhook do OpenWA. Espelha o que antes era feito dentro do listener
// `sock.ev.on('messages.upsert', ...)` do baileys.
async function processarEventoRecebido(evento, contexto) {
  const { config, resultados, indicePorSufixo, sessao } = contexto;

  if (evento.event !== 'message.received' && evento.event !== 'message.sent') return;
  const data = evento.data;
  if (!data) return;

  // Ignora grupos, canais, status e broadcasts — só interessam conversas 1:1.
  if (data.isGroup || (data.kind && data.kind !== 'individual')) return;

  const chatId = data.chatId || data.from;
  const numeroChat = openwa.numeroDoChatId(chatId);
  const isChatProprio = numeroChat === (sessao.phone || '').replace(/\D/g, '');

  // Mensagem enviada por nós mesmos (fromMe). Só interessa quando é no
  // nosso próprio chat (comando de relatório); do contrário, ignora — é
  // uma mensagem de confirmação que o próprio bot acabou de mandar.
  if (data.fromMe) {
    if (isChatProprio) {
      const textoComando = data.body || '';
      if (textoComando && normalizar(textoComando) === normalizar(config.comandoRelatorio)) {
        await openwa.enviarTexto(chatId, gerarResumo(resultados));
      }
    }
    return;
  }

  // A partir daqui só tratamos mensagens recebidas de verdade (fromMe === false).
  if (evento.event !== 'message.received') return;

  // Resolve o número real do remetente. Quando o WhatsApp entrega o
  // remetente como um id de privacidade (@lid), o OpenWA já resolve o
  // telefone quando possível em `senderPhone`.
  const numero = data.isLidSender && data.senderPhone
    ? data.senderPhone.replace(/\D/g, '')
    : numeroChat;

  let chaveReal = resultados[numero] ? numero : indicePorSufixo[chaveComparavel(numero)];
  const cliente = chaveReal ? resultados[chaveReal] : null;

  console.log(
    `📥 Mensagem recebida | chatId=${chatId} numero_resolvido=${numero} ` +
    `(via ${data.isLidSender ? 'senderPhone/lid' : 'chatId_direto'}) ` +
    `chave_casada=${chaveReal || 'NENHUMA'} cliente_encontrado=${!!cliente}`
  );

  if (!cliente) {
    console.log(`⚠️  Nenhum cliente correspondente a ${numero} em resultados.json.`);
    return;
  }

  // O bot não processa áudio; avisa o cliente e aguarda uma resposta em texto.
  if (data.type === 'audio' || data.type === 'voice') {
    console.log(`🎤 ${cliente.nome} mandou nota de voz — bot não escuta áudio, pedindo texto.`);
    await openwa.enviarTexto(chatId, MENSAGEM_NAO_ENTENDE_AUDIO);
    return;
  }

  if (cliente.status === 'aguardando_motivo_cancelamento') {
    const texto = data.body || '';
    if (texto) {
      cliente.motivoCancelamento = texto;
      cliente.status = 'cancelado';
      cliente.respostaEm = new Date().toLocaleString('pt-BR');
      salvarResultados(resultados);
      await openwa.enviarTexto(chatId, config.mensagemAckMotivoRecebido);
      console.log(`❌ ${cliente.nome} cancelou. Motivo: "${texto}"`);

      const resultadoForms = await enviarParaGoogleForms(cliente, 'cancelado', config);
      cliente.formsStatus = resultadoForms.ok ? 'enviado' : `falhou:${resultadoForms.motivo}`;
      salvarResultados(resultados);
    }
    return;
  }

  if (cliente.aguardandoLocalizacao) {
    if (data.type === 'location' && data.location) {
      cliente.localizacao = {
        lat: data.location.latitude,
        lng: data.location.longitude,
        origem: 'whatsapp',
      };
      cliente.aguardandoLocalizacao = false;
      salvarResultados(resultados);
      await openwa.enviarTexto(chatId, config.mensagemAckLocalizacaoRecebida);
      console.log(`📍 Localização (nativa) recebida de ${cliente.nome}`);
      return;
    }

    const textoLoc = data.body || '';

    if (textoLoc && contemLinkGoogleMaps(textoLoc)) {
      const url = extrairUrl(textoLoc);
      const coords = url ? await extrairCoordenadasDeLink(url) : null;

      if (coords) {
        cliente.localizacao = {
          lat: coords.lat,
          lng: coords.lng,
          origem: 'link_google_maps',
          linkOriginal: url,
        };
        cliente.aguardandoLocalizacao = false;
        salvarResultados(resultados);
        await openwa.enviarTexto(chatId, config.mensagemAckLocalizacaoRecebida);
        console.log(`📍 Localização (link do Google Maps) recebida de ${cliente.nome}`);
      } else {
        console.log(
          `⚠️  Link do Google Maps de ${cliente.nome} não pôde ser lido (sem coordenadas): ${url}`
        );
        if (!cliente.tutorialLocalizacaoEnviado) {
          cliente.tutorialLocalizacaoEnviado = true;
          salvarResultados(resultados);
          await openwa.enviarTexto(chatId, MENSAGEM_TUTORIAL_LOCALIZACAO);
        }
      }
      return;
    }

    if (!cliente.tutorialLocalizacaoEnviado) {
      cliente.tutorialLocalizacaoEnviado = true;
      salvarResultados(resultados);
      await openwa.enviarTexto(chatId, MENSAGEM_TUTORIAL_LOCALIZACAO);
      console.log(`📖 Tutorial de localização enviado para ${cliente.nome}`);
    } else {
      console.log(
        `⏳ Ignorando mensagem de ${cliente.nome} enquanto aguarda localização (tutorial já enviado).`
      );
    }
    return;
  }

  const textoComando = data.body || '';
  if (!textoComando) return;

  const classificacao = await classificarResposta(textoComando, config);
  cliente.respostaTexto = textoComando;
  cliente.respostaEm = new Date().toLocaleString('pt-BR');

  if (classificacao === 'cancelar') {
    cliente.status = 'aguardando_motivo_cancelamento';
    salvarResultados(resultados);
    await openwa.enviarTexto(chatId, config.mensagemMotivoCancelamento);
  } else if (classificacao === 'reagendar') {
    cliente.status = 'reagendar';
    salvarResultados(resultados);
    await openwa.enviarTexto(chatId, config.mensagemAckReagendar);

    const resultadoForms = await enviarParaGoogleForms(cliente, 'reagendar', config);
    cliente.formsStatus = resultadoForms.ok ? 'enviado' : `falhou:${resultadoForms.motivo}`;
    salvarResultados(resultados);
  } else if (classificacao === 'confirmado') {
    cliente.status = 'confirmado';

    const resultadoForms = await enviarParaGoogleForms(cliente, 'confirmado', config);
    cliente.formsStatus = resultadoForms.ok ? 'enviado' : `falhou:${resultadoForms.motivo}`;

    if (SOLICITAR_LOCALIZACAO) {
      cliente.aguardandoLocalizacao = true;
      salvarResultados(resultados);
      await openwa.enviarTexto(chatId, config.mensagemLocalizacao);
    } else {
      salvarResultados(resultados);
    }
  } else {
    cliente.status = 'sem_classificar';
    salvarResultados(resultados);
    await openwa.enviarTexto(chatId, config.mensagemFallback);
  }

  console.log(`💬 Resposta de ${cliente.nome}: "${textoComando}" -> ${cliente.status}`);
}

// ---------- Envio da fila ----------

async function processarFilaDeEnvio(config, resultados, mensagensConfirmacao) {
  const pendentes = Object.values(resultados).filter(
    (r) => r.status === 'aguardando_envio'
  );

  console.log(
    `\n🚀 Iniciando envio para ${pendentes.length} cliente(s), com intervalo de ${config.delayMinMinutos}-${config.delayMaxMinutos} min entre cada um.\n`
  );
  salvarStatus({
    conectado: true,
    enviando: true,
    total: pendentes.length,
    enviados: 0,
  });

  for (let i = 0; i < pendentes.length; i++) {
    const cliente = pendentes[i];
    const chatId = openwa.paraChatId(cliente.numero);

    // Alterna entre os templates do array
    const template = mensagensConfirmacao[i % mensagensConfirmacao.length];
    const texto = montarMensagem(template, cliente);

    try {
      // Abre a conversa com uma saudação aleatória antes da mensagem de
      // confirmação, para não soar como um disparo automático/robótico.
      const saudacao = saudacaoAleatoria();
      await openwa.definirDigitando(chatId, 'typing');
      await dormir(randomEntre(1000, 2500));
      await openwa.enviarTexto(chatId, saudacao);

      await dormir(randomEntre(1500, 3500));

      await openwa.definirDigitando(chatId, 'typing');
      await dormir(randomEntre(1500, 4000));
      await openwa.enviarTexto(chatId, texto);

      resultados[cliente.numero].status = 'enviado';
      resultados[cliente.numero].enviadoEm = new Date().toLocaleString('pt-BR');
      salvarResultados(resultados);
      salvarStatus({
        conectado: true,
        enviando: true,
        total: pendentes.length,
        enviados: i + 1,
      });

      console.log(
        `✅ (${i + 1}/${pendentes.length}) Mensagem enviada para ${cliente.nome}`
      );
    } catch (err) {
      console.log(`❌ Erro ao enviar para ${cliente.nome}:`, err.message);
    }

    const ultimo = i === pendentes.length - 1;
    if (!ultimo) {
      const esperaMs = randomEntre(
        config.delayMinMinutos * 60000,
        config.delayMaxMinutos * 60000
      );
      console.log(
        `⏳ Aguardando ${(esperaMs / 60000).toFixed(1)} min antes do próximo envio...\n`
      );
      await dormir(esperaMs);
    }
  }

  console.log('\n📨 Todas as mensagens da fila foram enviadas.');
  salvarStatus({
    conectado: true,
    enviando: false,
    total: pendentes.length,
    enviados: pendentes.length,
    concluido: true,
  });

  const sessao = await openwa.obterSessao();
  await openwa.enviarTexto(openwa.paraChatId(sessao.phone), gerarResumo(resultados));
  console.log('📋 Resumo enviado para você mesmo no WhatsApp.');
  console.log(
    `\nℹ️  A qualquer momento, mande "${config.comandoRelatorio}" para você mesmo no WhatsApp para receber um resumo atualizado.`
  );
}

// ---------- Programa principal ----------

async function iniciar() {
  const config = carregarConfig();
  const clientes = carregarClientes();
  const resultados = carregarResultados();

  const mensagensConfirmacao = MENSAGENS_CONFIRMACAO;

  // Inicializa resultados para clientes novos
  for (const c of clientes) {
    if (!resultados[c.numero]) {
      resultados[c.numero] = {
        nome: c.nome,
        numero: c.numero,
        data: c.data,
        janela: c.janela,
        endereco: c.endereco,
        ordemServico: c.ordemServico || '',
        operador: c.operador || '',
        status: 'aguardando_envio',
      };
    }
  }
  salvarResultados(resultados);
  salvarStatus({ conectado: false, enviando: false });

  console.log(`🔌 Conectando à sessão OpenWA "${process.env.OPENWA_SESSION_NAME || 'bot-disparador'}"...`);
  const sessao = await openwa.obterSessao();

  if (sessao.status !== 'ready') {
    console.log(
      `⚠️  Sessão "${sessao.name}" está com status "${sessao.status}". ` +
      `Escaneie o QR Code no dashboard do OpenWA (${(process.env.OPENWA_BASE_URL || 'http://localhost:2785')}) e reinicie o bot.`
    );
    salvarStatus({ conectado: false, enviando: false });
    process.exit(1);
  }

  console.log(`✅ Sessão conectada (${sessao.phone}).`);
  salvarStatus({ conectado: true, enviando: false });

  const indicePorSufixo = construirIndicePorSufixo(resultados);
  const contexto = { config, resultados, indicePorSufixo, sessao };

  const webhookHost = process.env.WEBHOOK_HOST || '127.0.0.1';
  const webhookPort = Number(process.env.WEBHOOK_PORT || 4001);
  const webhookPath = process.env.WEBHOOK_PATH || '/webhook';
  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (!webhookSecret) {
    throw new Error('WEBHOOK_SECRET não definido (veja bot/.env).');
  }

  // Registra/atualiza no OpenWA o webhook que aponta para este processo,
  // para receber as mensagens da sessão (recebidas e enviadas por nós).
  const urlPublicacao = `http://${webhookHost === '0.0.0.0' ? '127.0.0.1' : webhookHost}:${webhookPort}${webhookPath}`;
  await openwa.garantirWebhook({
    url: urlPublicacao,
    secret: webhookSecret,
    events: ['message.received', 'message.sent'],
  });
  console.log(`🔗 Webhook registrado no OpenWA: ${urlPublicacao}`);

  await iniciarServidorWebhook({
    host: webhookHost,
    port: webhookPort,
    path: webhookPath,
    secret: webhookSecret,
    aoReceberEvento: (evento) => processarEventoRecebido(evento, contexto),
  });
  console.log(`👂 Servidor de webhook escutando em ${webhookHost}:${webhookPort}${webhookPath}`);

  const checarParada = setInterval(() => {
    if (fs.existsSync(FLAG_PARADA_PATH)) {
      console.log('Sinal de parada detectado. Encerrando o motor...');
      clearInterval(checarParada);
      try {
        fs.unlinkSync(FLAG_PARADA_PATH);
      } catch (e) {}
      // A sessão do WhatsApp continua conectada no OpenWA — só este
      // processo (a lógica de negócio) é encerrado.
      process.exit(0);
    }
  }, 1000);

  const esperaInicialMs = obterEsperaInicialMs(config);
  console.log(
    `⏳ Aguardando ${(esperaInicialMs / 60000).toFixed(0)} minutos antes de iniciar os disparos...`
  );
  salvarStatus({ conectado: true, enviando: false, aguardandoInicio: true });
  setTimeout(() => {
    processarFilaDeEnvio(config, resultados, mensagensConfirmacao).catch((err) =>
      console.error('Erro ao processar fila de envio:', err)
    );
  }, esperaInicialMs);
}

iniciar().catch((err) => console.error('Erro fatal:', err));
