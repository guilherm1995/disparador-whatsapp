# Conectar o Google (ler a planilha de respostas)

A extensão usa `chrome.identity.getAuthToken` para ler, **só leitura**, a aba
"Respostas ao formulário 1" da planilha
`SEU_ID_DA_PLANILHA_GOOGLE` e tirar da fila quem já
confirmou/cancelou. Nenhuma chave secreta fica na extensão -- o login é do
próprio operador.

O erro **"bad client id"** ao clicar em *conectar* quer dizer que o
`oauth2.client_id` do `manifest.json` não é um cliente OAuth válido para uma
extensão. Para resolver, uma vez:

## 1. ID fixo da extensão

Já feito: o `manifest.json` tem um campo `key` que trava o ID em

    ID_FIXO_DA_EXTENSAO

em qualquer máquina. A chave PRIVADA que gerou isso está em
`../_chaves/gui-sender.pem` -- guarde fora da árvore de código, **não** versione.
(Recarregue a extensão em `chrome://extensions` depois de ter posto o `key`;
o `storage` local zera, porque o ID mudou -- recolha o OFS do Provedor de novo.)

## 2. Google Cloud Console  (console.cloud.google.com)

Com a conta Google que vai ler a planilha:

1. **Criar/escolher um projeto** (ex.: "gui-sender").
2. **APIs e Serviços → Biblioteca →** ativar a **Google Sheets API**.
3. **APIs e Serviços → Tela de permissão OAuth**:
   - Tipo **Externo**, salvar.
   - Em **Usuários de teste**, adicionar o e-mail do operador.
   - (Fica em "Testing" mesmo. O escopo `spreadsheets.readonly` é sensível;
     publicar exigiria verificação. Em teste, o token vale ~7 dias e depois
     pede o consentimento de novo -- ok para uso interno.)
4. **APIs e Serviços → Credenciais → Criar credenciais → ID do cliente OAuth**:
   - Tipo de aplicativo: **Extensão do Chrome**.
   - **ID do item:** `ID_FIXO_DA_EXTENSAO`
   - Copiar o **Client ID** gerado (termina em `.apps.googleusercontent.com`).

## 3. Colar no manifest

Trocar, em `extensao/manifest.json`:

    "oauth2": {
      "client_id": "<COLE O CLIENT ID NOVO AQUI>",
      "scopes": ["https://www.googleapis.com/auth/spreadsheets.readonly"]
    }

Recarregar a extensão em `chrome://extensions` e clicar em *conectar* de novo.
Vai abrir a tela de login do Google; escolher a conta e permitir.

## Se continuar dando erro

- **"bad client id"** ainda: o *Client ID* colado está errado, ou o tipo do
  cliente no console não é "Extensão do Chrome", ou o ID do item não bate com
  `ID_FIXO_DA_EXTENSAO` (confira em `chrome://extensions`).
- **"Acesso bloqueado / app não verificado"**: o e-mail não está em *Usuários
  de teste* na tela de permissão OAuth.
- **HTTP 403 ao ler a planilha**: a Sheets API não foi ativada no projeto, ou a
  conta que logou não tem acesso à planilha.
