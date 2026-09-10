# Disparador de Confirmação — extensão de WhatsApp Web

> Extensão de navegador (Manifest V3) que confirma agendamentos pelo WhatsApp Web e cruza as respostas com a planilha da operação — sem servidor, sem API paga e sem número de bot.

![status](https://img.shields.io/badge/status-portfolio-blue)
![licença](https://img.shields.io/badge/licen%C3%A7a-MIT-green)

## O que faz

A agenda do dia é coletada sozinha quando o operador abre o sistema de campo
numa aba — a extensão lê a exportação CSV ali mesmo. Ela filtra os pendentes
(data, turno, região, tipo de serviço), cruza com a planilha de respostas do
formulário para tirar quem já confirmou ou cancelou, e dispara a mensagem de
confirmação pelo WhatsApp Web, um contato por vez, com intervalo aleatório entre
eles. Usa a sessão do WhatsApp Web que o operador já tem aberta.

## Como está organizado

```
extensao/
  manifest.json          MV3: service worker + content scripts, permissão identity
  background/
    index.js             a fila: alarms, watchdog de envio, mensageria interna
    ofs.js               parse do CSV e o filtro de pendentes
    sheets.js            leitura (só GET) da planilha via chrome.identity
    defaults.js          os 20 templates de mensagem e a montagem
    storage.js           estado em chrome.storage.local (fila, config, enviados hoje)
  content/
    content.js/inject.js clicam "Enviar" no WhatsApp Web depois que a página carrega
    provedor.js          coletor do CSV na aba do sistema de campo
  dashboard/             popup: filtros, quantidade, iniciar/parar, fila
  OAUTH_SETUP.md         como registrar o cliente OAuth do Google, uma vez
```

## Decisões que valem comentário

**Sem servidor e sem API paga.** A versão anterior era um sidecar Node com uma
API de WhatsApp e um webhook assinado, mais um painel desktop. Tudo isso virou
uma extensão que age na página que o operador já usa. Menos peça para manter de
pé, e nada de número de bot para o WhatsApp bloquear.

**OAuth do próprio operador, não conta de serviço.** A planilha é lida com
`chrome.identity.getAuthToken`, escopo `spreadsheets.readonly`, login do
operador. Nenhuma credencial no código — diferente do painel antigo, que
carregava um JSON de conta de serviço, o que não pode viver numa extensão.

**ID da extensão fixado.** O `manifest.json` traz um campo `key` que trava o ID
em qualquer máquina. Sem ele, o ID sai do caminho da pasta e muda a cada
computador — e aí não casa com o *Item ID* registrado no cliente OAuth do Google
Cloud, que responde `bad client id`. Ver `extensao/OAUTH_SETUP.md`.

**Template por posição, não por sorteio.** `atribuirTemplates` embaralha os 20
textos uma vez por fila e distribui pela posição (`i % 20`): dois contatos
seguidos nunca recebem o mesmo texto, e a ordem muda a cada dia. `Math.random()`
solto repetiria por acaso, inclusive em vizinhos.

**Substituição na hora do envio.** `{SAUDACAO}` e `{DATA}` dependem do horário
real do disparo, que pode não ser quando a fila foi gerada — então o contato
guarda o template com os placeholders e a troca acontece no envio.

**Watchdog de envio.** Se o content script não confirmar um envio (seletor
mudou, página travou), um alarme de 45s destrava a fila em vez de deixá-la parada.

**"Já enviados hoje".** O `chrome.storage.local` guarda, por Ordem de Serviço,
quem recebeu mensagem no dia. Gerar a fila de novo mais tarde não reinclui essas
pessoas, a não ser que o operador confirme.

## Rodando

1. `chrome://extensions` → Modo do desenvolvedor → **Carregar sem compactação** →
   pasta `extensao/`.
2. Registrar o cliente OAuth uma vez — passo a passo em
   [`extensao/OAUTH_SETUP.md`](extensao/OAUTH_SETUP.md).
3. Abrir o WhatsApp Web e o sistema de campo em abas. No popup: **conectar** o
   Google, **buscar pendentes**, escolher a quantidade, **iniciar envio**.

## Aviso

Este repositório é uma versão de portfólio, extraída de um sistema que rodou em
produção. Foi anonimizado antes da publicação: nomes de empresas, domínios
internos, credenciais, sessões de mensageria e dados de clientes foram
substituídos por valores de exemplo. Os arquivos de configuração são gabaritos,
não os valores reais de operação.

O código está aqui como referência técnica. Para rodar de verdade, é preciso
apontar as variáveis de ambiente e os configs para um ambiente próprio.

## Licença

MIT — veja [LICENSE](LICENSE). Copyright (c) 2026 Guilherme da Silva dos Santos.
