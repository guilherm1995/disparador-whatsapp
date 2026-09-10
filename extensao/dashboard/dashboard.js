const badge = document.getElementById('badge-status');
const ofsStatus = document.getElementById('ofs-status');
const googleStatus = document.getElementById('google-status');
const btnConectarGoogle = document.getElementById('btn-conectar-google');
const btnDesconectarGoogle = document.getElementById('btn-desconectar-google');

const fHoje = document.getElementById('f-hoje');
const fAmanha = document.getElementById('f-amanha');
const fTurno = document.getElementById('f-turno');
const btnBuscar = document.getElementById('btn-buscar');

const cardQuantidade = document.getElementById('card-quantidade');
const totalEncontrado = document.getElementById('total-encontrado');
const sliderQuantidade = document.getElementById('slider-quantidade');
const valorQuantidade = document.getElementById('valor-quantidade');
const intervaloMin = document.getElementById('intervalo-min');
const intervaloMax = document.getElementById('intervalo-max');
const esperaInicial = document.getElementById('espera-inicial');
const tempoEstimado = document.getElementById('tempo-estimado');
const btnGerar = document.getElementById('btn-gerar');

const caixaRepetidos = document.getElementById('caixa-repetidos');
const textoRepetidos = document.getElementById('texto-repetidos');
const btnRepetidosSim = document.getElementById('btn-repetidos-sim');
const btnRepetidosNao = document.getElementById('btn-repetidos-nao');

const btnIniciar = document.getElementById('btn-iniciar');
const btnParar = document.getElementById('btn-parar');
const progresso = document.getElementById('progresso');
const tbody = document.querySelector('#tabela-fila tbody');

function enviarAcao(action, extra) {
    return chrome.runtime.sendMessage({ action, ...extra });
}

// Reseta a cada busca nova — cada "Buscar pendentes" pergunta de novo se
// tiver repetido, não fica marcado pra sempre.
let incluirEnviadosHoje = false;

function coletarFiltros() {
    const datasAlvo = [];
    if (fHoje.checked) datasAlvo.push('hoje');
    if (fAmanha.checked) datasAlvo.push('amanha');

    const regioes = Array.from(document.querySelectorAll('.f-regiao:checked')).map((el) => el.value);
    const tiposServico = Array.from(document.querySelectorAll('.f-tipo:checked')).map((el) => el.value);

    return {
        datasAlvo: datasAlvo.length ? datasAlvo : ['hoje'],
        janela: fTurno.value,
        regioes,
        tiposServico,
        incluirEnviadosHoje,
    };
}

function formatarRelativo(timestamp) {
    if (!timestamp) return 'ainda não coletado';
    const minutos = Math.round((Date.now() - timestamp) / 60000);
    if (minutos < 1) return 'agora mesmo';
    if (minutos < 60) return `${minutos} min atrás`;
    const horas = Math.floor(minutos / 60);
    return `${horas}h${String(minutos % 60).padStart(2, '0')} atrás`;
}

async function atualizarOfsStatus() {
    const resposta = await enviarAcao('obter_ofs');
    ofsStatus.textContent = resposta.total
        ? `${resposta.total} linha(s) — última coleta ${formatarRelativo(resposta.atualizadoEm)}.`
        : 'Nenhum dado ainda — abra o Provedor numa aba e aguarde a coleta automática.';
}

async function atualizarGoogleStatus() {
    const resposta = await enviarAcao('status_google');
    googleStatus.textContent = resposta.conectado
        ? 'Conectado — quem já confirmou/cancelou na planilha não entra na lista.'
        : 'Não conectado — a lista não vai excluir quem já respondeu pela planilha.';
    btnConectarGoogle.hidden = !!resposta.conectado;
    btnDesconectarGoogle.hidden = !resposta.conectado;
}

btnConectarGoogle.addEventListener('click', async () => {
    const resposta = await enviarAcao('conectar_google');
    if (!resposta.ok) alert('Não deu pra conectar: ' + resposta.error);
    atualizarGoogleStatus();
});

btnDesconectarGoogle.addEventListener('click', async () => {
    await enviarAcao('desconectar_google');
    atualizarGoogleStatus();
});

function formatarDuracao(totalMin) {
    if (totalMin < 60) return `${totalMin} min`;
    const horas = Math.floor(totalMin / 60);
    return `${horas}h${String(totalMin % 60).padStart(2, '0')}`;
}

function tempoEstimadoTexto(quantidade, min, max, espera) {
    const mediaMin = (Number(min) + Number(max)) / 2;
    const totalMin = Math.round(quantidade * mediaMin);
    return `primeiro envio em ~${formatarDuracao(Number(espera) || 0)}, disparo total ~${formatarDuracao(totalMin)}`;
}

function atualizarTempoEstimado() {
    const quantidade = Number(sliderQuantidade.value);
    valorQuantidade.textContent = quantidade;
    tempoEstimado.textContent = tempoEstimadoTexto(quantidade, intervaloMin.value, intervaloMax.value, esperaInicial.value);
}

async function buscarPendentes() {
    btnBuscar.disabled = true;
    const filtros = coletarFiltros();
    const resposta = await enviarAcao('contar_pendentes', { filtros });
    btnBuscar.disabled = false;

    if (!resposta.ok) {
        totalEncontrado.textContent = resposta.error;
        cardQuantidade.hidden = false;
        caixaRepetidos.hidden = true;
        sliderQuantidade.max = 0;
        sliderQuantidade.value = 0;
        atualizarTempoEstimado();
        return;
    }

    const { config } = await enviarAcao('obter_estado');
    intervaloMin.value = config.delayMinMinutos;
    intervaloMax.value = config.delayMaxMinutos;
    esperaInicial.value = config.esperaInicialMinutos;

    const avisoSheets = resposta.sheetsAplicado
        ? ` (planilha tem ${resposta.sheetsRespostasTotal} resposta(s); ${resposta.excluidosPorSheets || 0} já confirmado/cancelado excluído)`
        : ' (sem cruzar com o Sheets — conecte o Google acima pra filtrar quem já respondeu)';
    totalEncontrado.textContent = `${resposta.total} pendente(s) encontrado(s) com esse filtro.${avisoSheets}`;
    sliderQuantidade.max = resposta.total;
    sliderQuantidade.value = resposta.total;
    cardQuantidade.hidden = false;
    atualizarTempoEstimado();

    if (resposta.repetidosHoje > 0 && !incluirEnviadosHoje) {
        textoRepetidos.textContent = `⚠️ ${resposta.repetidosHoje} pessoa(s) já receberam mensagem hoje e ficaram de fora dessa lista. Deseja enviar de novo pra elas mesmo assim?`;
        caixaRepetidos.hidden = false;
    } else {
        caixaRepetidos.hidden = true;
    }
}

btnBuscar.addEventListener('click', () => {
    incluirEnviadosHoje = false;
    buscarPendentes();
});

btnRepetidosSim.addEventListener('click', () => {
    incluirEnviadosHoje = true;
    caixaRepetidos.hidden = true;
    buscarPendentes();
});

btnRepetidosNao.addEventListener('click', () => {
    caixaRepetidos.hidden = true;
});

sliderQuantidade.addEventListener('input', atualizarTempoEstimado);
intervaloMin.addEventListener('input', atualizarTempoEstimado);
intervaloMax.addEventListener('input', atualizarTempoEstimado);
esperaInicial.addEventListener('input', atualizarTempoEstimado);

btnGerar.addEventListener('click', async () => {
    const { config } = await enviarAcao('obter_estado');
    await enviarAcao('salvar_config', {
        config: {
            ...config,
            delayMinMinutos: Number(intervaloMin.value),
            delayMaxMinutos: Number(intervaloMax.value),
            esperaInicialMinutos: Number(esperaInicial.value),
        },
    });

    const filtros = coletarFiltros();
    const resposta = await enviarAcao('gerar_lista', { filtros: { ...filtros, quantidade: Number(sliderQuantidade.value) } });
    if (!resposta.ok) {
        alert(resposta.error);
        return;
    }
    totalEncontrado.textContent = `${resposta.naFila} na fila (de ${resposta.totalPendentes} pendentes no filtro).`;
    atualizarTela();
});

btnIniciar.addEventListener('click', async () => {
    const resposta = await enviarAcao('iniciar');
    if (!resposta.ok) alert(resposta.error);
    atualizarTela();
});

btnParar.addEventListener('click', async () => {
    await enviarAcao('parar');
    atualizarTela();
});

function renderFila(fila) {
    tbody.innerHTML = '';
    for (const c of fila) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
      <td>${c.nome || ''}</td>
      <td>${c.numero || ''}</td>
      <td>${c.data || ''}</td>
      <td>${c.turno || ''}</td>
      <td class="status-${c.status}">${c.status}</td>
      <td>${c.tentativas || 0}</td>
    `;
        tbody.appendChild(tr);
    }
}

function renderStatus(status) {
    badge.textContent = status.rodando ? 'rodando' : (status.erro ? 'erro' : 'parado');
    badge.className = 'badge' + (status.rodando ? ' rodando' : '') + (status.erro ? ' erro' : '');

    btnIniciar.disabled = !!status.rodando;
    btnParar.disabled = !status.rodando;

    const partes = [];
    partes.push(`${status.enviados || 0} de ${status.total || 0} enviados`);
    if (status.processando) partes.push('enviando agora…');
    if (status.contatoAtual) partes.push(`contato atual: ${status.contatoAtual}`);
    if (status.rodando && !status.processando && status.proximoEnvioEm) {
        const faltamS = Math.max(0, Math.round((status.proximoEnvioEm - Date.now()) / 1000));
        partes.push(faltamS > 0 ? `próximo envio em ${faltamS}s` : 'próximo envio a qualquer momento');
    }
    if (status.erro === 'aba_nao_encontrada') partes.push('⚠️ abra o WhatsApp Web em outra aba para continuar.');
    progresso.textContent = partes.join(' — ');
}

async function atualizarTela() {
    const { fila, status } = await enviarAcao('obter_estado');
    renderFila(fila || []);
    renderStatus(status || {});
    atualizarOfsStatus();
    atualizarGoogleStatus();
}

atualizarTela();
setInterval(atualizarTela, 5000);
