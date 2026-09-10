// Roda no MAIN world da página web.whatsapp.com. Só inicializa window.Store
// pra status/diagnóstico (usado pelo botão "get-status" do dashboard) — o
// envio de mensagem NÃO passa mais por aqui, ver content/content.js.
//
// Por quê: `Store.Chat.find()` (o jeito "padrão" de abrir chat com contato
// novo, usado por libs como whatsapp-web.js) está quebrado nesta versão do
// WhatsApp Web — lança "this.findImpl is not a function". A alternativa via
// `Store.Chat.add()` manual parece funcionar (não lança erro) mas é só um
// objeto local solto — a mensagem nunca chega no servidor (confirmado ao
// vivo em 22/08/2026: chat sumia depois de recarregar a página). O envio de
// verdade agora usa a navegação `web.whatsapp.com/send?phone=X&text=Y` (o
// mesmo link "conversar sem salvar contato" que o próprio WhatsApp expõe),
// que resolve/abre o chat do jeito oficial — content.js cuida disso.

const isWhatsappLoaded = () => !!document.querySelector('#pane-side');
const isWebpackLoaded = () => ('function' === typeof webpackJsonp || window.webpackChunkwhatsapp_web_client || window.require);

console.logOk = (msg) => console.log(`%c[GuiSender] ${msg}`, 'color: #16a34a; font-weight: bold;');
console.logErr = (msg) => console.log(`%c[GuiSender] ${msg}`, 'color: #dc2626; font-weight: bold;');

function initStoreOld() {
    const inject = function () {
        return (
            (inject.mID = Math.random().toString(36).substring(7)),
            (inject.mObj = {}),
            (window.webpackChunkbuild || window.webpackChunkwhatsapp_web_client).push([
                [inject.mID],
                {},
                function (i) {
                    Object.keys(i.m).forEach(function (n) {
                        inject.mObj[n] = i(n);
                    });
                },
            ]),
            {
                findModule: function (i) {
                    let obj = [];
                    Object.keys(inject.mObj).forEach(function (a) {
                        let element = inject.mObj[a];
                        if (void 0 !== element) {
                            if ('string' == typeof i) {
                                if ('object' == typeof element.default) for (let e in element.default) e == i && obj.push(element);
                                for (let e in element) e == i && obj.push(element);
                            } else {
                                if ('function' != typeof i) throw new TypeError('findModule só aceita string ou function');
                                i(element) && obj.push(element);
                            }
                        }
                    });
                    return obj;
                },
            }
        );
    };

    return new Promise((resolve, reject) => {
        try {
            if (window.require && window.importDefault) {
                const e = (mod) => window.require(mod);
                const i = (mod) => window.importDefault(mod);

                window.Store = {
                    Chat: e('WAWebChatCollection')?.ChatCollection,
                    Contact: e('WAWebContactCollection')?.ContactCollection,
                    Me: e('WAWebUserPrefsMeUser'),
                };
                window.Store.InitType = 'old_method_1';
            } else {
                const mR = inject();
                window.Store = Object.assign({}, mR.findModule((e) => e.default && e.default.Chat)[0]?.default || {});
                window.Store.Me = mR.findModule((e) => e?.default?.PLATFORMS && e?.default?.Conn)[0]?.default;
                window.Store.InitType = 'old_method_2';
            }
            resolve();
        } catch (error) {
            reject('initStoreOld :: ' + error);
        }
    });
}

const GuiSender = (window.GuiSender = { ready: false });

GuiSender.getMeuNumero = function () {
    try {
        return window.Store?.Me?.getMaybeMeUser?.()?.user || null;
    } catch (error) {
        return null;
    }
};

let initInterval = null;
let tentativas = 0;

function initMain() {
    tentativas = 0;
    initInterval = setInterval(() => {
        if (!isWhatsappLoaded() || !isWebpackLoaded()) return;

        initStoreOld()
            .then(() => {
                if (window.Store?.Chat) {
                    clearInterval(initInterval);
                    GuiSender.ready = true;
                    console.logOk('Store inicializado :: ' + window.Store.InitType);
                    window.postMessage({ type: 'gui_store_ready', payload: { initType: window.Store.InitType } }, '*');
                } else {
                    tentativas++;
                }
            })
            .catch((err) => {
                tentativas++;
                console.logErr('initMain :: ' + err);
            });

        if (tentativas > 20) {
            clearInterval(initInterval);
            console.logErr('Não foi possível inicializar o Store depois de várias tentativas.');
            window.postMessage({ type: 'gui_store_failed' }, '*');
        }
    }, 1000);
}

window.addEventListener('GuiSender::get-status', function () {
    window.postMessage({
        type: 'gui_status',
        payload: { ready: GuiSender.ready, meuNumero: GuiSender.getMeuNumero() },
    }, '*');
});

initMain();
