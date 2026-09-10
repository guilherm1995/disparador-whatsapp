import { obterConfig, salvarConfig, obterFila, salvarFila, obterStatus, atualizarStatus, obterOfs, salvarOfs, obterEnviadosHoje, registrarEnvio } from './storage.js';
import { montarMensagem, atribuirTemplates } from './defaults.js';
import { parseCsvParaObjetos, filtrarPendentes, removerJaTratados } from './ofs.js';
import { conectarGoogle, desconectarGoogle, obterRespostasConfirmadas } from './sheets.js';

const PROVEDOR_MATCH = 'https://campo.provedor.example/*';

const ALARME_PROXIMO_ENVIO = 'gui_proximo_envio';
const ALARME_RETRY_ABA = 'gui_retry_aba';
const ALARME_WATCHDOG_ENVIO = 'gui_watchdog_envio';
const WATCHDOG_ENVIO_MS = 45000;

function delayMs(min, max) {
    const minMs = Math.max(0, Number(min) || 0) * 60000;
    const maxMs = Math.max(minMs, (Number(max) || Number(min) || 0) * 60000);
    return minMs + Math.random() * (maxMs - minMs);
}

async function encontrarAbaWhatsapp() {
    const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    return tabs[0] || null;
}

async function notificar(titulo, mensagem) {
    try {
        await chrome.notifications.create({
            type: 'basic',
            iconUrl: 'icons/icon128.png',
            title: titulo,
            message: mensagem,
        });
    } catch (_) {}
}

async function processarProximo() {
    const status = await obterStatus();
    if (!status.rodando) return;

    const fila = await obterFila();
    const proximo = fila.find((c) => c.status === 'aguardando_envio');

    if (!proximo) {
        await atualizarStatus({ rodando: false, processando: false, erro: null, finalizadoEm: Date.now() });
        await notificar('GUI Sender', 'Fila de envio concluída.');
        return;
    }

    const tab = await encontrarAbaWhatsapp();
    if (!tab) {
        const quando = Date.now() + 60000;
        await atualizarStatus({ erro: 'aba_nao_encontrada', proximoEnvioEm: quando });
        chrome.alarms.create(ALARME_RETRY_ABA, { when: quando });
        return;
    }

    const texto = montarMensagem(proximo.mensagemTemplate, proximo.nome, proximo.data, proximo.turno);

    // Navega a aba pro link "conversar sem salvar contato" do próprio
    // WhatsApp (?phone=&text=) — é o único jeito confiável de abrir o chat
    // (Store.Chat.find/add não funcionam, ver content/content.js). O clique
    // de verdade em "Enviar" quem faz é o content.js, depois que a página
    // recarrega — por isso aqui só dispara e espera o aviso de volta
    // (mensagem 'envio_concluido'), sem segurar a Promise.
    await chrome.storage.local.set({ envioPendente: { id: proximo.id, numero: proximo.numero, iniciadoEm: Date.now() } });
    await atualizarStatus({ processando: true, erro: null, contatoAtual: proximo.numero, proximoEnvioEm: null });

    const url = `https://web.whatsapp.com/send?phone=${encodeURIComponent(proximo.numero)}&text=${encodeURIComponent(texto)}`;
    await chrome.tabs.update(tab.id, { url });

    // Se o content.js nunca confirmar (seletor sumiu, página travou, etc.),
    // esse alarme garante que a fila não fica parada pra sempre.
    chrome.alarms.create(ALARME_WATCHDOG_ENVIO, { when: Date.now() + WATCHDOG_ENVIO_MS });
}

// Chamado quando content.js confirma (ou desiste de) um envio, ou quando o
// watchdog estoura. Atualiza a fila e agenda o próximo envio.
async function finalizarEnvio({ id, ok, erro }) {
    await chrome.alarms.clear(ALARME_WATCHDOG_ENVIO);
    await chrome.storage.local.remove('envioPendente');

    const filaAtual = await obterFila();
    const idx = filaAtual.findIndex((c) => c.id === id);
    if (idx >= 0) {
        if (ok) {
            filaAtual[idx].status = 'enviado';
            filaAtual[idx].enviadoEm = Date.now();
            await registrarEnvio(filaAtual[idx].ordemServico);
        } else {
            filaAtual[idx].tentativas = (filaAtual[idx].tentativas || 0) + 1;
            if (filaAtual[idx].tentativas >= 3) {
                filaAtual[idx].status = 'erro_envio';
            }
            filaAtual[idx].ultimoErro = erro || 'erro desconhecido';
        }
        await salvarFila(filaAtual);
    }

    const enviados = filaAtual.filter((c) => c.status === 'enviado').length;
    await atualizarStatus({ processando: false, enviados, contatoAtual: null });

    const statusAtualizado = await obterStatus();
    if (!statusAtualizado.rodando) return;

    const config = await obterConfig();
    const proximoDelay = delayMs(config.delayMinMinutos, config.delayMaxMinutos);
    const quando = Date.now() + proximoDelay;
    await atualizarStatus({ proximoEnvioEm: quando });
    chrome.alarms.create(ALARME_PROXIMO_ENVIO, { when: quando });
}

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARME_PROXIMO_ENVIO || alarm.name === ALARME_RETRY_ABA) {
        processarProximo().catch((err) => console.error('processarProximo ::', err));
    }
    if (alarm.name === ALARME_WATCHDOG_ENVIO) {
        chrome.storage.local.get('envioPendente').then(({ envioPendente }) => {
            if (envioPendente) {
                finalizarEnvio({ id: envioPendente.id, ok: false, erro: 'tempo_esgotado_sem_confirmacao' })
                    .catch((err) => console.error('finalizarEnvio (watchdog) ::', err));
            }
        });
    }
});

async function iniciar() {
    const fila = await obterFila();
    if (!fila.some((c) => c.status === 'aguardando_envio')) {
        return { ok: false, error: 'Nenhum contato aguardando envio na fila.' };
    }

    const config = await obterConfig();
    const total = fila.length;
    const enviados = fila.filter((c) => c.status === 'enviado').length;
    await atualizarStatus({ rodando: true, processando: false, erro: null, total, enviados, iniciadoEm: Date.now() });

    const esperaInicialMs = Math.max(0, Number(config.esperaInicialMinutos) || 0) * 60000;
    const quando = Date.now() + esperaInicialMs;
    await atualizarStatus({ proximoEnvioEm: quando });
    chrome.alarms.create(ALARME_PROXIMO_ENVIO, { when: quando });
    return { ok: true };
}

async function parar() {
    await chrome.alarms.clear(ALARME_PROXIMO_ENVIO);
    await chrome.alarms.clear(ALARME_RETRY_ABA);
    await chrome.alarms.clear(ALARME_WATCHDOG_ENVIO);
    await chrome.storage.local.remove('envioPendente');
    await atualizarStatus({ rodando: false, processando: false, contatoAtual: null, proximoEnvioEm: null });
    return { ok: true };
}

// Recebe o CSV bruto do Provedor (mandado por content/provedor.js) e guarda já
// parseado — a filtragem em si só acontece quando o usuário pede "Gerar lista".
async function receberOfs(csvTexto) {
    const linhas = parseCsvParaObjetos(csvTexto);
    await salvarOfs(linhas);
    return { ok: true, total: linhas.length };
}

// Aplica o filtro do OFS e, se o operador já conectou o Google, tira quem já
// confirmou/cancelou (cruzando pela Ordem de Serviço). Sem conexão, segue só
// com o filtro do OFS mesmo — não bloqueia o resto por causa do Sheets.
async function pendentesFiltrados({ datasAlvo, janela, tiposServico, regioes, incluirEnviadosHoje }) {
    const { linhas, atualizadoEm } = await obterOfs();
    if (!linhas.length) {
        return { ok: false, error: 'Nenhum dado do OFS ainda. Abra o Provedor numa aba e espere a coleta automática.' };
    }

    let pendentes = filtrarPendentes(linhas, { datasAlvo, janela, tiposServico, regioes });

    const sheets = await obterRespostasConfirmadas();
    let excluidosPorSheets = 0;
    if (sheets.ok) {
        const resultado = removerJaTratados(pendentes, sheets.respostas);
        pendentes = resultado.pendentes;
        excluidosPorSheets = resultado.excluidos;
    }

    // Quem já recebeu mensagem hoje (rodada anterior de "Gerar fila" no
    // mesmo dia) fica separado — não entra na lista principal a não ser que
    // o operador confirme explicitamente ("incluirEnviadosHoje"). Nada de
    // reenviar em silêncio.
    const enviadosHoje = await obterEnviadosHoje();
    const repetidos = pendentes.filter((p) => enviadosHoje.has(p.ordemServico));
    if (!incluirEnviadosHoje) {
        pendentes = pendentes.filter((p) => !enviadosHoje.has(p.ordemServico));
    }

    return {
        ok: true,
        pendentes,
        ofsAtualizadoEm: atualizadoEm,
        sheetsAplicado: sheets.ok,
        sheetsErro: sheets.ok ? null : sheets.error,
        sheetsRespostasTotal: sheets.ok ? sheets.respostas.length : null,
        excluidosPorSheets,
        repetidosHoje: repetidos.length,
    };
}

// Só conta quantos batem no filtro — não mexe na fila. Usado pro dashboard
// mostrar o total antes do operador decidir a quantidade a disparar.
async function contarPendentes(filtros) {
    const r = await pendentesFiltrados(filtros);
    if (!r.ok) return r;
    return {
        ok: true,
        total: r.pendentes.length,
        ofsAtualizadoEm: r.ofsAtualizadoEm,
        sheetsAplicado: r.sheetsAplicado,
        sheetsErro: r.sheetsErro,
        sheetsRespostasTotal: r.sheetsRespostasTotal,
        excluidosPorSheets: r.excluidosPorSheets,
        repetidosHoje: r.repetidosHoje,
    };
}

// Monta a fila de envio a partir de pendentes já filtrados (saída de
// filtrarPendentes, ver background/ofs.js), respeitando o limite de
// quantidade escolhido pelo operador.
async function gerarLista({ quantidade, ...filtros }) {
    const r = await pendentesFiltrados(filtros);
    if (!r.ok) return r;

    const pendentes = r.pendentes;
    const limite = Number.isFinite(quantidade) && quantidade > 0 ? Math.min(quantidade, pendentes.length) : pendentes.length;
    const selecionados = pendentes.slice(0, limite);

    // Cada contato já sai da geração da fila com o template sorteado (por
    // posição, não por Math.random() solto) — garante que ninguém adjacente
    // na fila recebe o mesmo texto. Ver defaults.js:atribuirTemplates.
    const templates = atribuirTemplates(selecionados.length);
    const fila = selecionados.map((p, i) => ({
        id: `c${Date.now()}_${i}`,
        ...p,
        mensagemTemplate: templates[i],
        status: 'aguardando_envio',
        tentativas: 0,
    }));

    await salvarFila(fila);
    await atualizarStatus({ rodando: false, processando: false, total: fila.length, enviados: 0, erro: null, contatoAtual: null });
    return { ok: true, totalPendentes: pendentes.length, naFila: fila.length };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    (async () => {
        switch (msg.action) {
            case 'store_event':
                if (msg.type === 'gui_store_failed') {
                    console.warn('Content script reportou falha ao inicializar o Store na aba', sender.tab?.id);
                }
                sendResponse({ ok: true });
                break;
            case 'iniciar':
                sendResponse(await iniciar());
                break;
            case 'parar':
                sendResponse(await parar());
                break;
            case 'ofs_csv_coletado':
                sendResponse(await receberOfs(msg.csv || ''));
                break;
            case 'obter_ofs': {
                const { linhas, atualizadoEm } = await obterOfs();
                sendResponse({ total: linhas.length, atualizadoEm });
                break;
            }
            case 'contar_pendentes':
                sendResponse(await contarPendentes(msg.filtros || {}));
                break;
            case 'gerar_lista':
                sendResponse(await gerarLista(msg.filtros || {}));
                break;
            case 'envio_concluido':
                await finalizarEnvio({ id: msg.id, ok: msg.ok, erro: msg.erro });
                sendResponse({ ok: true });
                break;
            case 'conectar_google':
                sendResponse(await conectarGoogle({ interativo: true }));
                break;
            case 'desconectar_google':
                await desconectarGoogle();
                sendResponse({ ok: true });
                break;
            case 'status_google': {
                const r = await conectarGoogle({ interativo: false });
                sendResponse({ conectado: r.ok });
                break;
            }
            case 'obter_estado': {
                const [config, fila, status] = await Promise.all([obterConfig(), obterFila(), obterStatus()]);
                sendResponse({ config, fila, status });
                break;
            }
            case 'salvar_config':
                await salvarConfig(msg.config);
                sendResponse({ ok: true });
                break;
            default:
                sendResponse({ ok: false, error: 'ação desconhecida' });
        }
    })();
    return true; // resposta assíncrona
});

// content_scripts só entra em navegações novas depois de instalado/recarregado
// — sem isso, uma aba do Provedor que já estava aberta na hora do install nunca
// ganha o coletor automático até dar F5 nela.
async function injetarAlohaEmAbasAbertas() {
    try {
        const tabs = await chrome.tabs.query({ url: PROVEDOR_MATCH });
        for (const tab of tabs) {
            try {
                await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/provedor.js'] });
            } catch (_) {}
        }
    } catch (_) {}
}

chrome.runtime.onInstalled.addListener(injetarAlohaEmAbasAbertas);
chrome.runtime.onStartup.addListener(injetarAlohaEmAbasAbertas);
