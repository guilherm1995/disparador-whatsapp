// Parse do CSV bruto do Provedor (Oracle Field Service) e filtro de pendentes.
// Porta de gui/painel_operacional.py (carregar_ofs:160-165, filtrar_pendentes:181-350).
// Parser de linha CSV portado de painel-operacional/extensao-de-export-csv/content.js:46-78.

function parseLinhaCsv(linha) {
    const cells = [];
    let atual = '';
    let dentroDeAspas = false;
    let i = 0;

    while (i < linha.length) {
        const char = linha[i];
        if (char === '"') {
            if (dentroDeAspas && linha[i + 1] === '"') {
                atual += '"';
                i += 2;
                continue;
            }
            dentroDeAspas = !dentroDeAspas;
        } else if (char === ',' && !dentroDeAspas) {
            cells.push(atual);
            atual = '';
            i++;
            continue;
        } else {
            atual += char;
        }
        i++;
    }
    cells.push(atual);
    return cells;
}

function tirarAspas(cell) {
    return String(cell == null ? '' : cell)
        .replace(/^﻿/, '')
        .replace(/^"|"$/g, '');
}

export function parseCsvParaObjetos(csvTexto) {
    const linhas = csvTexto.split(/\r?\n/).filter((l) => l.trim());
    if (linhas.length === 0) return [];

    const headers = parseLinhaCsv(linhas[0]).map((h) => tirarAspas(h).trim());
    const linhasDados = [];

    for (let i = 1; i < linhas.length; i++) {
        const cells = parseLinhaCsv(linhas[i]).map((c) => tirarAspas(c).trim());
        const obj = {};
        headers.forEach((h, idx) => {
            // Colunas repetidas (ex.: "Tipo de Atividade" aparece 2x no export) —
            // guarda a primeira em nome puro e a segunda como "<nome>.1", igual
            // ao pandas faz ao ler o mesmo CSV (col, col.1).
            const chave = obj[h] === undefined ? h : `${h}.1`;
            obj[chave] = cells[idx] ?? '';
        });
        linhasDados.push(obj);
    }

    return linhasDados;
}

// Cidade -> cluster interno, de/para de referência (não editar — fonte é
// painel-operacional/config/parametros.json:clusters; só as cidades ativas hoje).
export const CIDADE_PARA_CLUSTER = {
    BERTIOGA: 'CGT', CARAGUATATUBA: 'CGT', ILHABELA: 'CGT',
    'SAO SEBASTIAO': 'CGT', 'SÃO SEBASTIÃO': 'CGT', UBATUBA: 'CGT',
    'BARRA DO PIRAI': 'RIO', 'BARRA DO PIRAÍ': 'RIO', 'BARRA MANSA': 'RIO',
    'COMENDADOR LEVY GASPARIAN': 'RIO', ITATIAIA: 'RIO', 'MIGUEL PEREIRA': 'RIO',
    'PARAIBA DO SUL': 'RIO', 'PARAÍBA DO SUL': 'RIO', 'PATY DO ALFERES': 'RIO',
    PINHEIRAL: 'RIO', 'PORTO REAL': 'RIO', RESENDE: 'RIO', 'TRES RIOS': 'RIO',
    'TRÊS RIOS': 'RIO', VALENCA: 'RIO', 'VALENÇA': 'RIO', VASSOURAS: 'RIO',
    'VOLTA REDONDA': 'RIO', 'ANGRA DOS REIS': 'RIO', CORDEIRO: 'RIO',
};

export const REGIOES = { CGT: 'Litoral SP', RIO: 'Sul RJ' };

function normalizarTelefone(bruto) {
    const digitos = String(bruto || '').replace(/\D/g, '');
    if (!digitos) return '';
    if (digitos.startsWith('55') && digitos.length >= 12) return digitos;
    if (digitos.length === 10 || digitos.length === 11) return '55' + digitos;
    return digitos;
}

function tratarChaveOs(valor) {
    return String(valor || '').split('.')[0].trim();
}

function parseDataFlexivel(valor) {
    const texto = String(valor || '').trim().split(' ')[0];
    const m = texto.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
    if (!m) return null;
    let [, d, mes, ano] = m;
    if (ano.length === 2) ano = (Number(ano) > 50 ? '19' : '20') + ano;
    const data = new Date(Number(ano), Number(mes) - 1, Number(d));
    return isNaN(data.getTime()) ? null : data;
}

function mesmaData(a, b) {
    return !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

const FALLBACK_TIPO = {
    ATIVAÇÃO: 'ATIVA', ATIVACAO: 'ATIVA',
    'MUDANÇA DE ENDEREÇO': 'MUDAN', 'MUDANCA DE ENDERECO': 'MUDAN',
    REPARO: 'REPARO',
    'UPGRADE/DOWNGRADE': 'UPGRADE|DOWNGRADE',
    'MUDANÇA DE CÔMODO': 'CÔMODO|COMODO', 'MUDANCA DE COMODO': 'CÔMODO|COMODO',
};

// "Status da Atividade" do próprio Provedor (não é o status do WhatsApp —
// esse aqui é se o técnico já foi/concluiu/cancelou no sistema deles).
// De/para de referência (mesmo critério de "pende" de
// painel-operacional/config/parametros.json:status). Só exclui quando reconhece
// um status "encerrado"; coluna vazia/desconhecida não bloqueia a linha —
// melhor mandar de mais do que esconder tudo por um valor novo/erro de parse.
const STATUS_ENCERRADOS = ['CONCLUÍDO', 'CONCLUIDO', 'CANCELADO', 'NÃO CONCLUÍDO', 'NAO CONCLUIDO', 'SUSPENSO'];

function statusEncerrado(valor) {
    const v = String(valor || '').trim().toUpperCase();
    if (!v) return false;
    return STATUS_ENCERRADOS.some((s) => v.includes(s));
}

// dataAlvo: 'hoje' | 'amanha' | Date | 'dd/mm/aaaa'.
function resolverDataAlvo(dataAlvo) {
    if (dataAlvo instanceof Date) return dataAlvo;
    if (dataAlvo === 'hoje') return new Date();
    if (dataAlvo === 'amanha' || dataAlvo === 'amanhã') return new Date(Date.now() + 86400000);
    return parseDataFlexivel(dataAlvo);
}

// Porta de filtrar_pendentes (painel_operacional.py:181-350). Diferenças
// propositais: sem escrita/consulta ao Google Forms aqui (isso é
// `removerJaTratados`, separado) e com filtro de região novo (não existia
// no painel Python).
export function filtrarPendentes(linhasOfs, { datasAlvo = ['hoje'], janela = 'AMBAS', tiposServico = [], regioes = [] } = {}) {
    const datasResolvidas = datasAlvo.map(resolverDataAlvo).filter(Boolean);
    const tiposNormalizados = (tiposServico || []).map((t) => t.trim().toUpperCase()).filter((t) => t && t !== 'TODOS');
    const regioesNormalizadas = (regioes || []).map((r) => r.toUpperCase());

    const vistos = new Set();
    const pendentes = [];

    for (const linha of linhasOfs) {
        const dataLinha = parseDataFlexivel(linha['Data']);
        if (!datasResolvidas.some((d) => mesmaData(dataLinha, d))) continue;

        if (statusEncerrado(linha['Status da Atividade'])) continue;

        if (janela !== 'AMBAS') {
            const intervalo = String(linha['Intervalo de Tempo'] || '').toUpperCase();
            if (janela === 'MANHÃ' && !/MANH|\bAM\b/.test(intervalo)) continue;
            if (janela === 'TARDE' && !/TARD|\bPM\b/.test(intervalo)) continue;
        }

        const tipoServico = String(linha['Tipo de Atividade.1'] || linha['Tipo de Atividade'] || '').trim();
        if (tiposNormalizados.length) {
            const tipoUpper = tipoServico.toUpperCase();
            const bate = tiposNormalizados.some((alvo) => {
                if (tipoUpper.includes(alvo)) return true;
                const fallback = FALLBACK_TIPO[alvo];
                return fallback ? new RegExp(fallback).test(tipoUpper) : false;
            });
            if (!bate) continue;
        }

        const cidade = String(linha['Cidade'] || '').trim().toUpperCase();
        if (regioesNormalizadas.length) {
            const cluster = CIDADE_PARA_CLUSTER[cidade] || '';
            if (!regioesNormalizadas.includes(cluster)) continue;
        }

        const telefone = normalizarTelefone(linha['Telefone Celular'] || linha['Telefone']);
        if (telefone.length < 12) continue;

        const os = tratarChaveOs(linha['Ordem de Serviço']);
        if (!os || vistos.has(os)) continue;
        vistos.add(os);

        pendentes.push({
            nome: String(linha['Nome'] || '').trim(),
            numero: telefone,
            data: String(linha['Data'] || '').trim(),
            turno: String(linha['Intervalo de Tempo'] || '').trim(),
            endereco: String(linha['Endereço'] || '').trim(),
            ordemServico: os,
            operador: String(linha['Recurso'] || '').trim(),
            tipoServico,
            cidade: String(linha['Cidade'] || '').trim(),
            regiao: REGIOES[CIDADE_PARA_CLUSTER[cidade]] || '',
            statusAtividade: String(linha['Status da Atividade'] || '').trim(),
        });
    }

    return pendentes;
}

// Remove quem já confirmou/cancelou, cruzando pela Ordem de Serviço com a
// planilha de respostas (background/sheets.js entrega [{ordemServico, status}]).
// Devolve a lista já filtrada + quantos foram cortados, pra dar pra mostrar
// no dashboard que o cruzamento realmente aconteceu.
export function removerJaTratados(pendentes, respostasForms) {
    const statusPorOs = new Map();
    for (const r of respostasForms || []) {
        const os = tratarChaveOs(r.ordemServico);
        if (!os) continue;
        const atual = statusPorOs.get(os) || '';
        const status = String(r.status || '').toUpperCase();
        if (!atual || status.includes('CONFIRMADO')) statusPorOs.set(os, status);
    }
    // O rótulo gravado na planilha pra cancelamento é "CANCELAR" (é o valor
    // literal do Google Form, GOOGLE_FORMS_CONFIG.statusLabels.cancelado em
    // bot/index.js — confirmado também em
    // painel-operacional/web/fontes/confirmacao.py:356, que normaliza pra
    // "CANCELADO" antes de comparar). "CANCELADO" sozinho nunca bate.
    const restantes = pendentes.filter((p) => {
        const st = statusPorOs.get(p.ordemServico) || '';
        return !(st.includes('CONFIRMADO') || st.includes('CANCELAR') || st.includes('CANCELADO'));
    });
    return { pendentes: restantes, excluidos: pendentes.length - restantes.length };
}
