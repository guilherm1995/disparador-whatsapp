# Disparador de Confirmação — WhatsApp com resposta estruturada

> Confirma agendamentos com clientes por WhatsApp, interpreta a resposta e devolve o resultado estruturado para a planilha da operação.

![status](https://img.shields.io/badge/status-portfolio-blue)
![licença](https://img.shields.io/badge/licen%C3%A7a-MIT-green)

## O que faz

A agenda do dia chega em CSV. O disparador manda a mensagem de confirmação para
cada cliente, escuta a resposta por webhook, classifica em **SIM / REAGENDAR /
CANCELAR**, e grava o resultado de volta na planilha. Quando o cliente confirma,
ele ainda pede o pin de localização — o que reduz o "endereço não localizado"
que aparece do outro lado, no monitor de campo.

## Como está organizado

```
bot/
  index.js            orquestra a campanha: lê a agenda, dispara, acompanha
  openwaClient.js     cliente HTTP da API de WhatsApp
  webhookServer.js    recebe as respostas, valida assinatura
painel/
  painel_operacional.py   painel desktop (CustomTkinter) para operar a campanha
  painel_config.json      gabarito de configuração
```

## Decisões que valem comentário

**Webhook, não polling.** A resposta chega por webhook assinado. O servidor
valida a assinatura antes de processar — endpoint aberto que aceita qualquer
POST vira porta de entrada.

**Intervalo aleatório entre disparos.** Os campos `delay_min` e `delay_max`
espaçam os envios com jitter. Disparo em rajada num número de WhatsApp é a forma
mais rápida de perder o número.

**Interpretar resposta humana.** Cliente não responde "SIM" — responde "pode
vir", "ok", "confirmado", "sim!!". A classificação normaliza acento, caixa e
pontuação antes de casar, e cai para revisão manual quando não tem confiança,
em vez de chutar.

**Tutorial de localização.** Quando o cliente não sabe mandar o pin, o bot manda
o passo a passo em vez de desistir. Parece detalhe — foi o que fez a taxa de
resposta com localização subir.

## Rodando

```bash
cd bot && npm install
cp .env.example .env       # preencha antes de rodar
node index.js
```

Painel desktop:

```bash
cd painel && pip install -r requirements.txt
python painel_operacional.py
```

Depende de uma instância da API de WhatsApp acessível em `OPENWA_BASE_URL`.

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
