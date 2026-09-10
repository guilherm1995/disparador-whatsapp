// Config padrão de envio. Editável pelo dashboard (fica salva em
// chrome.storage.local em "config").
//
// A extensão só dispara — não classifica resposta nem responde
// automaticamente, isso ficou por conta do operador.

// "Bom dia"/"Boa tarde"/"Boa noite" pelo horário real do envio — não é
// sorteado, seria estranho mandar "boa tarde" às 8h da manhã.
export function saudacaoPorHorario() {
    const hora = new Date().getHours();
    if (hora < 12) return 'Bom dia';
    if (hora < 18) return 'Boa tarde';
    return 'Boa noite';
}

// "22/08/2026" -> "hoje"/"amanhã" quando bate com a data real; datas fora
// desse intervalo (não deveria acontecer, já que o filtro só deixa
// hoje/amanhã passar) caem no texto original como reserva.
function dataRelativa(dataStr) {
    const m = String(dataStr || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (!m) return dataStr || '';

    const [, d, mes, anoBruto] = m;
    const ano = anoBruto.length === 2 ? `20${anoBruto}` : anoBruto;
    const dataAlvo = new Date(Number(ano), Number(mes) - 1, Number(d));
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    dataAlvo.setHours(0, 0, 0, 0);

    const diffDias = Math.round((dataAlvo - hoje) / 86400000);
    if (diffDias === 0) return 'hoje';
    if (diffDias === 1) return 'amanhã';
    return dataStr;
}

// "MANHÃ" / "08:00 - 12:00 (Manhã)" / etc. -> "manhã"/"tarde"; texto
// original como reserva se não reconhecer nada.
function turnoNormalizado(turno) {
    const t = String(turno || '').toUpperCase();
    if (/MANH/.test(t)) return 'manhã';
    if (/TARD/.test(t)) return 'tarde';
    return turno || '';
}

// 20 variações, tom de mensagem de atendente escrevendo de verdade (não bot
// robotizado repetindo o mesmo texto) — sorteada uma por contato. A saudação
// já vem embutida via {SAUDACAO} (calculada pelo horário do envio, não
// sorteada) e a data é sempre relativa ("hoje"/"amanhã"), nunca a data crua.
export const MENSAGENS_CONFIRMACAO = [
    '{SAUDACAO}, tudo bem? Falo da Provedora Fibra, referente à solicitação de {NOME}. Gostaria de confirmar o atendimento agendado para {DATA}, no período da {TURNO}. Podemos confirmar?',
    '{SAUDACAO}! Aqui é da Provedora Fibra, sobre o chamado de {NOME}. Passando pra confirmar a visita técnica de {DATA}, na {TURNO}. Tudo certo pra receber a equipe?',
    '{SAUDACAO}, {NOME}! Sou da Provedora Fibra, entrando em contato sobre o seu atendimento de {DATA} ({TURNO}). Consegue confirmar pra gente?',
    '{SAUDACAO}! Falo da Provedora Fibra referente à solicitação em nome de {NOME}. O atendimento está previsto pra {DATA}, período da {TURNO} — pode confirmar?',
    '{SAUDACAO}, tudo bem? Aqui é da Provedora Fibra. Vi que tem um atendimento agendado em seu nome pra {DATA}, na {TURNO}. Confirma que vai ter alguém no local?',
    '{SAUDACAO}! Da Provedora Fibra aqui, sobre a solicitação de {NOME}. Só confirmando: o técnico vai até você {DATA}, no período da {TURNO}. Pode ser?',
    '{SAUDACAO}, {NOME}, tudo certo? Falo da Provedora Fibra a respeito do seu chamado — atendimento marcado pra {DATA}, {TURNO}. Confirma?',
    '{SAUDACAO}! Aqui é da Provedora Fibra. Referente à solicitação de {NOME}, gostaria de confirmar se {DATA} de {TURNO} continua bom pra visita técnica.',
    '{SAUDACAO}, tudo bem por aí? Sou da Provedora Fibra, sobre o atendimento de {NOME} previsto pra {DATA} ({TURNO}). Posso confirmar com você?',
    '{SAUDACAO}! Falo da Provedora Fibra a respeito da solicitação em nome de {NOME}. A visita está agendada pra {DATA}, {TURNO} — confirma que vai dar certo?',
    '{SAUDACAO}, {NOME}! Da Provedora Fibra falando. Passando pra confirmar o atendimento de {DATA}, período da {TURNO}. Tudo certo?',
    '{SAUDACAO}! Sou da Provedora Fibra, referente ao chamado de {NOME}. O técnico está previsto pra {DATA} de {TURNO} — confirma a presença de alguém no local?',
    '{SAUDACAO}, tudo bem? Aqui é da Provedora Fibra sobre a solicitação de {NOME}. Confirmando o atendimento de {DATA}, na {TURNO}, combinado?',
    '{SAUDACAO}! Falo da Provedora Fibra referente ao seu chamado. Tá previsto pra {DATA}, período da {TURNO} — consegue confirmar?',
    '{SAUDACAO}, {NOME}, tudo bem? Da Provedora Fibra aqui, sobre o atendimento marcado pra {DATA} de {TURNO}. Vai ter alguém no local pra receber o técnico?',
    '{SAUDACAO}! Aqui é da Provedora Fibra, a respeito da solicitação de {NOME}. Confirma pra mim se {DATA}, {TURNO}, ainda funciona pra você?',
    '{SAUDACAO}, tudo certo? Sou da Provedora Fibra referente ao chamado de {NOME} — atendimento previsto pra {DATA} na {TURNO}. Podemos manter?',
    '{SAUDACAO}! Falo da Provedora Fibra sobre a solicitação de {NOME}. Só confirmando o atendimento de {DATA}, período da {TURNO}, combinado assim mesmo?',
    '{SAUDACAO}, {NOME}! Da Provedora Fibra, referente ao seu chamado. Tá agendado pra {DATA} de {TURNO} — confirma pra mim?',
    '{SAUDACAO}! Aqui é da Provedora Fibra a respeito da solicitação de {NOME}. Passando pra confirmar {DATA}, {TURNO}, tá tudo certo pra receber a visita?',
];

export const CONFIG_PADRAO = {
    delayMinMinutos: 5,
    delayMaxMinutos: 7,
    esperaInicialMinutos: 1,
};

function embaralhado(array) {
    const copia = [...array];
    for (let i = copia.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia;
}

// O bot antigo (bot/index.js:744) NÃO sorteava com Math.random() — usava
// `mensagensConfirmacao[i % length]`, o índice da posição na fila. Isso
// garante que dois contatos seguidos nunca pegam o mesmo texto (só repete
// depois de esgotar as 20). Math.random() puro não garante isso — pode
// repetir por acaso, inclusive em contatos consecutivos.
//
// Aqui: embaralha uma cópia das 20 uma vez por fila gerada e distribui pela
// posição — mesma garantia do bot antigo, mais a ordem mudando a cada
// fila/dia. Cada contato guarda o template (com os placeholders) — a
// substituição de {SAUDACAO}/{DATA} acontece na hora do envio, não aqui,
// porque dependem do horário/dia real do envio, que pode não ser o mesmo
// momento em que a fila foi gerada.
export function atribuirTemplates(quantidade) {
    if (quantidade <= 0) return [];
    const embaralhados = embaralhado(MENSAGENS_CONFIRMACAO);
    return Array.from({ length: quantidade }, (_, i) => embaralhados[i % embaralhados.length]);
}

export function montarMensagem(template, nome, data, turno) {
    const base = template || MENSAGENS_CONFIRMACAO[0];
    return base
        .replace(/{SAUDACAO}/g, saudacaoPorHorario())
        .replace(/{NOME}/g, nome || '')
        .replace(/{DATA}/g, dataRelativa(data))
        .replace(/{TURNO}/g, turnoNormalizado(turno));
}
