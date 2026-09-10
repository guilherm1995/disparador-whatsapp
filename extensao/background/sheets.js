// Leitura (só leitura, GET) da planilha de respostas do formulário, pra
// saber quem já confirmou/cancelou e não mandar mensagem de novo. Usa OAuth
// do próprio operador via chrome.identity — nenhuma chave secreta embutida
// na extensão (diferente do google_credentials.json do painel antigo, que é
// uma chave de conta de serviço e não pode viver em código de extensão).

const SHEET_ID = 'SEU_ID_DA_PLANILHA_GOOGLE';
const ABA_FORMS = 'Respostas ao formulário 1';

export async function conectarGoogle({ interativo = true } = {}) {
    try {
        const token = await chrome.identity.getAuthToken({ interactive: interativo });
        return { ok: true, token: token?.token || token };
    } catch (error) {
        return { ok: false, error: String(error?.message || error) };
    }
}

export async function desconectarGoogle() {
    try {
        const { token } = await chrome.identity.getAuthToken({ interactive: false }).catch(() => ({}));
        if (token) {
            await fetch(`https://oauth2.googleapis.com/revoke?token=${token}`, { method: 'POST' });
            await chrome.identity.removeCachedAuthToken({ token });
        }
    } catch (_) {
        // sem token em cache — nada a revogar
    }
}

function colunaOs(headers) {
    return headers.findIndex((h) => {
        const l = h.toLowerCase().trim();
        return (l.includes('ordem') && (l.includes('serviço') || l.includes('servico'))) || l === 'os';
    });
}

function colunaStatus(headers) {
    return headers.findIndex((h) => {
        const l = h.toLowerCase().trim();
        return l.includes('status') || l.includes('situa') || l.includes('confirma');
    });
}

// Devolve [{ ordemServico, status }] — mesmo formato que
// background/ofs.js:removerJaTratados espera.
export async function obterRespostasConfirmadas() {
    const conexao = await conectarGoogle({ interativo: false });
    if (!conexao.ok) {
        return { ok: false, error: 'nao_conectado' };
    }

    const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${encodeURIComponent(ABA_FORMS)}`;
    const resp = await fetch(url, { headers: { Authorization: `Bearer ${conexao.token}` } });

    if (resp.status === 401) {
        // token expirado/revogado — limpa do cache pra próxima tentativa pedir login de novo
        await chrome.identity.removeCachedAuthToken({ token: conexao.token }).catch(() => {});
        return { ok: false, error: 'token_expirado' };
    }
    if (!resp.ok) {
        return { ok: false, error: `HTTP ${resp.status}` };
    }

    const dados = await resp.json();
    const linhas = dados.values || [];
    if (linhas.length < 2) return { ok: true, respostas: [] };

    const headers = linhas[0].map((h) => String(h || ''));
    const idxOs = colunaOs(headers);
    const idxStatus = colunaStatus(headers);
    if (idxOs < 0 || idxStatus < 0) {
        return { ok: false, error: 'colunas_nao_encontradas' };
    }

    const respostas = linhas.slice(1).map((linha) => ({
        ordemServico: linha[idxOs] || '',
        status: linha[idxStatus] || '',
    })).filter((r) => r.ordemServico);

    return { ok: true, respostas };
}
