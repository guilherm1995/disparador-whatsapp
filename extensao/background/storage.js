import { CONFIG_PADRAO } from './defaults.js';

export async function obterConfig() {
    const { config } = await chrome.storage.local.get('config');
    return { ...CONFIG_PADRAO, ...(config || {}) };
}

export async function salvarConfig(config) {
    await chrome.storage.local.set({ config });
}

export async function obterFila() {
    const { fila } = await chrome.storage.local.get('fila');
    return fila || [];
}

export async function salvarFila(fila) {
    await chrome.storage.local.set({ fila });
}

export async function obterStatus() {
    const { status } = await chrome.storage.local.get('status');
    return status || { rodando: false, processando: false, enviados: 0, total: 0, erro: null };
}

export async function salvarStatus(status) {
    await chrome.storage.local.set({ status });
}

export async function atualizarStatus(patch) {
    const atual = await obterStatus();
    const novo = { ...atual, ...patch };
    await salvarStatus(novo);
    return novo;
}

export async function obterOfs() {
    const { ofsLinhas, ofsAtualizadoEm } = await chrome.storage.local.get(['ofsLinhas', 'ofsAtualizadoEm']);
    return { linhas: ofsLinhas || [], atualizadoEm: ofsAtualizadoEm || null };
}

export async function salvarOfs(linhas) {
    await chrome.storage.local.set({ ofsLinhas: linhas, ofsAtualizadoEm: Date.now() });
}

function hojeIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Memória de quem já recebeu mensagem hoje — pra "Gerar fila" de novo mais
// tarde no mesmo dia não incluir (e reenviar pra) quem já foi mandado numa
// rodada anterior. Guarda por Ordem de Serviço, com a data; entradas de
// outros dias são descartadas sozinhas (não precisa "resetar" nada).
export async function obterEnviadosHoje() {
    const { enviosPorOs } = await chrome.storage.local.get('enviosPorOs');
    const hoje = hojeIso();
    return new Set((enviosPorOs || []).filter((e) => e.data === hoje).map((e) => e.ordemServico));
}

export async function registrarEnvio(ordemServico) {
    if (!ordemServico) return;
    const { enviosPorOs } = await chrome.storage.local.get('enviosPorOs');
    const hoje = hojeIso();
    // Poda entradas com mais de 3 dias — não precisa crescer pra sempre.
    const limiteAntigo = new Date(Date.now() - 3 * 86400000);
    const lista = (enviosPorOs || []).filter((e) => new Date(e.data) >= limiteAntigo);
    lista.push({ ordemServico, data: hoje });
    await chrome.storage.local.set({ enviosPorOs: lista });
}
