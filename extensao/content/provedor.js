// Roda em campo.provedor.example (Oracle Field Service / OFS). Baixa
// a exportação bruta de hoje e amanhã, das áreas atendidas, e manda pro
// background — sem popup, sem clique, sem gerar arquivo. Mecanismo (URL de
// export + fetch autenticado por cookie de sessão) portado de
// `painel-operacional/extensao-de-export-csv/content.js:404-453` (extensão já
// publicada que faz a mesma coisa, mas baixando um arquivo pro usuário).

// providerId -> cluster interno (mesmo de/para de painel-operacional/config/parametros.json).
var AREAS_OFS = { '9301': 'RIO', '9163': 'CGT' };

function comoIso(data) {
    const yyyy = data.getFullYear();
    const mm = String(data.getMonth() + 1).padStart(2, '0');
    const dd = String(data.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

function montarUrlExportOfs(dataStr, providerId) {
    const timestamp = Date.now();
    return `https://campo.provedor.example/?m=gridexport&a=download&itype=manage&providerId=${providerId}` +
        `&date=${dataStr}&panel=top&view=time&downloadId=mdivejeiiirk0wck2ud&dates=${dataStr}&recursively=1&&${timestamp}`;
}

// Junta vários CSVs (um por dia/área) mantendo só o primeiro cabeçalho.
function juntarCsvsOfs(csvs) {
    const partes = [];
    csvs.forEach((csv) => {
        if (!csv || !csv.trim()) return;
        if (partes.length === 0) {
            partes.push(csv.trimEnd());
        } else {
            const linhas = csv.split('\n').slice(1).join('\n').trimEnd();
            if (linhas.trim()) partes.push(linhas);
        }
    });
    return partes.join('\n');
}

async function baixarDiaOfs(dataStr, providerId) {
    try {
        const resp = await fetch(montarUrlExportOfs(dataStr, providerId), { credentials: 'include' });
        if (!resp.ok) return '';
        return await resp.text();
    } catch (erro) {
        console.error('[GuiSender OFS] erro ao baixar', dataStr, providerId, erro);
        return '';
    }
}

async function coletarOfs() {
    const hoje = new Date();
    const amanha = new Date(hoje.getTime() + 86400000);
    const datas = [comoIso(hoje), comoIso(amanha)];
    const providerIds = Object.keys(AREAS_OFS);

    const csvs = [];
    for (const providerId of providerIds) {
        for (const dataStr of datas) {
            const csv = await baixarDiaOfs(dataStr, providerId);
            if (csv) csvs.push(csv);
            await new Promise((resolve) => setTimeout(resolve, 400));
        }
    }

    const csvFinal = juntarCsvsOfs(csvs);
    if (!csvFinal.trim()) {
        console.warn('[GuiSender OFS] nenhum dado baixado (sessão expirada ou sem atividades).');
        return;
    }

    try {
        await chrome.runtime.sendMessage({ action: 'ofs_csv_coletado', csv: csvFinal, coletadoEm: Date.now() });
        console.log('[GuiSender OFS] dados enviados pro background.');
    } catch (erro) {
        // Popup/background sem ouvinte no instante exato não é erro real.
    }
}

// Evita reduplicar o intervalo se o content script for injetado mais de uma
// vez na mesma aba (recarga da extensão, por exemplo).
if (!window.__guiSenderOfsAtivo) {
    window.__guiSenderOfsAtivo = true;
    coletarOfs();
    setInterval(coletarOfs, 20 * 60 * 1000);
}
