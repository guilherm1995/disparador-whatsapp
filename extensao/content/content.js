// Roda no ISOLATED world (contexto normal de content script), em toda página
// web.whatsapp.com — inclusive depois que o próprio envio navega pra
// `/send?phone=...&text=...`. Injeta inject.js só pra status/diagnóstico
// (Store não é mais usado pra enviar — ver `tentarEnviarPendente` abaixo).

(function injectScript() {
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL('content/inject.js');
    s.onload = function () {
        this.remove();
    };
    (document.head || document.documentElement).appendChild(s);
})();

window.addEventListener('message', function (event) {
    if (event.source !== window || !event.data || !event.data.type) return;
    const { type, payload } = event.data;
    if (type === 'gui_store_ready' || type === 'gui_store_failed' || type === 'gui_status') {
        chrome.runtime.sendMessage({ action: 'store_event', type, payload }).catch(() => {});
    }
});

chrome.runtime.onMessage.addListener(function (msg) {
    if (msg.action === 'get_status') {
        window.dispatchEvent(new CustomEvent('GuiSender::get-status'));
    }
});

// ---------------------------------------------------------------------------
// Envio via navegação (o mecanismo de verdade — ver nota abaixo).
// ---------------------------------------------------------------------------
//
// `Store.Chat.find()` está quebrado nesta versão do WhatsApp Web
// ("this.findImpl is not a function"), e `Store.Chat.get()` só enxerga chat
// que já está carregado na coleção em memória — que pode não incluir um
// contato novo OU um contato antigo que não está na lista visível. Um chat
// criado manualmente via `Store.Chat.add()` parece funcionar (não lança
// erro), mas é só um objeto local solto: a mensagem nunca chega no servidor
// (confirmado ao vivo — chat sumia depois de um F5).
//
// O jeito confiável é o mesmo link "conversar sem salvar contato"
// (`web.whatsapp.com/send?phone=X&text=Y`) que o próprio WhatsApp expõe
// publicamente — resolve/abre o chat de verdade (existente ou novo) do
// mesmo jeito que abrir manualmente, e já vem com o texto pré-preenchido.
// Só falta clicar em enviar.

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function aguardarCaixaPreenchida(textoEsperado, tentativasMax = 50) {
    for (let i = 0; i < tentativasMax; i++) {
        const caixa = document.querySelector('#main [contenteditable="true"][role="textbox"]');
        if (caixa && caixa.innerText && caixa.innerText.trim().length > 0) return caixa;
        await sleep(300);
    }
    return null;
}

async function aguardarBotaoEnviar(tentativasMax = 15) {
    for (let i = 0; i < tentativasMax; i++) {
        const botao = document.querySelector('span[data-icon="send"], span[data-icon="wds-ic-send-filled"]')?.closest('button');
        if (botao) return botao;
        await sleep(300);
    }
    return null;
}

async function tentarEnviarPendente() {
    const { envioPendente } = await chrome.storage.local.get('envioPendente');
    if (!envioPendente) return;

    const finalizar = async (ok, erro) => {
        await chrome.storage.local.remove('envioPendente');
        chrome.runtime.sendMessage({ action: 'envio_concluido', id: envioPendente.id, ok, erro }).catch(() => {});
    };

    try {
        const caixa = await aguardarCaixaPreenchida(envioPendente.texto);
        if (!caixa) {
            await finalizar(false, 'caixa_de_texto_nao_carregou');
            return;
        }

        // Pausa curta antes de mandar — não precisa parecer digitação
        // humana aqui (a variação de mensagem/horário já cuida disso),
        // só dá tempo da página assentar antes do clique.
        await sleep(800 + Math.random() * 700);

        const botao = await aguardarBotaoEnviar();
        if (!botao) {
            await finalizar(false, 'botao_enviar_nao_encontrado');
            return;
        }

        botao.click();
        await sleep(600);
        await finalizar(true, null);
    } catch (erro) {
        await finalizar(false, String(erro));
    }
}

tentarEnviarPendente();
