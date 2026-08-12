const http = require('http');
const crypto = require('crypto');

function verificarAssinatura(rawBody, assinatura, secret) {
  if (!assinatura || !secret) return false;
  const esperado = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const bufAssinatura = Buffer.from(assinatura);
  const bufEsperado = Buffer.from(esperado);
  if (bufAssinatura.length !== bufEsperado.length) return false;
  return crypto.timingSafeEqual(bufAssinatura, bufEsperado);
}

// Sobe um servidor HTTP simples que recebe os eventos de webhook do OpenWA
// (message.received / message.sent), valida a assinatura HMAC e repassa o
// payload já decodificado para `aoReceberEvento`. Responde 200 assim que o
// evento é aceito, e processa de forma assíncrona (evita estourar o timeout
// do webhook enquanto a classificação por IA roda).
function iniciarServidorWebhook({ host, port, path: caminho, secret, aoReceberEvento }) {
  const servidor = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== caminho) {
      res.writeHead(404).end();
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks);
      const assinatura = req.headers['x-openwa-signature'];

      if (!verificarAssinatura(rawBody, assinatura, secret)) {
        console.log('⚠️  Webhook recebido com assinatura inválida — ignorado.');
        res.writeHead(401).end();
        return;
      }

      let evento;
      try {
        evento = JSON.parse(rawBody.toString('utf-8'));
      } catch (e) {
        res.writeHead(400).end();
        return;
      }

      res.writeHead(200).end('OK');

      Promise.resolve(aoReceberEvento(evento)).catch((err) => {
        console.log('❌ Erro ao processar evento de webhook:', err.message);
      });
    });
  });

  return new Promise((resolve, reject) => {
    servidor.on('error', reject);
    servidor.listen(port, host, () => resolve(servidor));
  });
}

module.exports = { iniciarServidorWebhook };
