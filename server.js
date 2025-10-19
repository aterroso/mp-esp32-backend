/**
 * Backend Mercado Pago + MQTT para ESP32
 * - Gera Pix dinâmico (QR) via Mercado Pago
 * - Integra com Webhook de confirmação
 * - Publica status no MQTT para o ESP32 liberar relé
 *
 * Rotas:
 *  POST /api/payments/pix        { amount, description, deviceId }
 *  POST /api/payments/card       { amount, description, deviceId, pos_id }  (esqueleto)
 *  POST /webhook                 (recebe notificações do Mercado Pago)
 *  GET  /health
 *
 * Segurança:
 *  - Nunca exponha o ACCESS TOKEN ao ESP32
 *  - Valide assinatura do webhook (veja docs do MP) - aqui deixamos TODO
 *  - Use variáveis de ambiente (Render.com) para chaves
 */

const express = require('express');
const bodyParser = require('body-parser');
const axios = require('axios');
const mqtt = require('mqtt');
require('dotenv').config();

const app = express();
app.use(bodyParser.json());

// ----------- Config via .env -----------
const {
  MP_ACCESS_TOKEN,              // Token do Mercado Pago (test ou prod)
  BASE_URL,                     // URL pública deste backend (ex.: https://seuapp.onrender.com)
  MQTT_URL = "mqtt://broker.emqx.io",
  MQTT_USERNAME = "",
  MQTT_PASSWORD = "",
  MQTT_TOPIC_PREFIX = "devices",
  PORT = 3000
} = process.env;

// ----------- MQTT -----------
const mqttOpts = {
  username: MQTT_USERNAME || undefined,
  password: MQTT_PASSWORD || undefined
};
const mqttClient = mqtt.connect(MQTT_URL, mqttOpts);
mqttClient.on('connect', () => console.log('[MQTT] conectado'));
mqttClient.on('error', (e) => console.error('[MQTT] erro:', e.message));

function notifyDevice(deviceId, payload) {
  const topic = `${MQTT_TOPIC_PREFIX}/${deviceId}/payment_status`;
  mqttClient.publish(topic, JSON.stringify(payload), { qos: 1 });
  console.log('[MQTT] publish', topic, payload);
}

// ----------- Mapa simples em memória para relacionar payment_id -> deviceId -----------
// Em produção, troque por Redis/DB.
const paymentToDevice = new Map();

// ----------- Mercado Pago helpers -----------
const MP = axios.create({
  baseURL: "https://api.mercadopago.com",
  headers: {
    Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
    "Content-Type": "application/json"
  },
  timeout: 15000
});

async function mpCreatePix(amount, description) {
  // Docs: POST /v1/payments com payment_method_id: "pix"
  const { data } = await MP.post("/v1/payments", {
    transaction_amount: Number(amount),
    description: description || "Pagamento Pix",
    payment_method_id: "pix",
    // payer é opcional em Pix; em testes, pode definir e-mail fake:
    // payer: { email: "comprador_teste@example.com" },
    notification_url: BASE_URL ? `${BASE_URL}/webhook` : undefined
  });
  return data;
}

async function mpGetPayment(paymentId) {
  const { data } = await MP.get(`/v1/payments/${paymentId}`);
  return data;
}

// (Esqueleto) Criar ordem no terminal Point (cartão)
async function mpCreatePointOrder(amount, description, pos_id) {
  // Dependendo da região, a API de "Orders" / "Point" pode variar.
  // Aqui, deixamos um esqueleto para você ajustar com a doc da sua conta/região.
  // A ideia é criar a ordem e o terminal receber o valor automaticamente.
  return {
    id: `order_${Date.now()}`,
    status: "pending",
    amount,
    description,
    pos_id
  };
}

// ----------- Rotas -----------

// Health check
app.get('/health', (_, res) => res.json({ ok: true }));

// Criar Pix
app.post('/api/payments/pix', async (req, res) => {
  try {
    const { amount, description, deviceId } = req.body || {};
    if (!amount || !deviceId) return res.status(400).json({ error: "amount e deviceId são obrigatórios" });

    const pay = await mpCreatePix(amount, description);
    // Guardar relação payment_id -> deviceId
    paymentToDevice.set(String(pay.id), String(deviceId));

    const qrTxt = pay.point_of_interaction?.transaction_data?.qr_code || null;
    const qrB64 = pay.point_of_interaction?.transaction_data?.qr_code_base64 || null;

    res.json({
      payment_id: pay.id,
      status: pay.status,
      qr_txt: qrTxt,
      qr_b64: qrB64,
      expires_at: pay.date_of_expiration || null
    });
  } catch (e) {
    console.error('[pix] erro', e.response?.data || e.message);
    res.status(500).json({ error: "Falha ao criar Pix" });
  }
});

// (Opcional) Criar pagamento no cartão (Point)
app.post('/api/payments/card', async (req, res) => {
  try {
    const { amount, description, deviceId, pos_id } = req.body || {};
    if (!amount || !deviceId || !pos_id) return res.status(400).json({ error: "amount, deviceId, pos_id são obrigatórios" });

    const order = await mpCreatePointOrder(amount, description, pos_id);
    // Guarde a relação order_id -> deviceId em produção (e vincule ao payment quando existir)
    res.json({ order });
  } catch (e) {
    console.error('[card] erro', e.response?.data || e.message);
    res.status(500).json({ error: "Falha ao criar cobrança no Point" });
  }
});

// Webhook Mercado Pago
app.post('/webhook', async (req, res) => {
  try {
    // TODO: validar assinatura do webhook (X-Signature, etc.), conforme docs do MP
    const body = req.body || {};
    console.log('[webhook] recebido:', JSON.stringify(body));

    // Notificações de pagamento geralmente vêm como { type: "payment", data: { id: "123" } }
    if (body.type === 'payment' && body.data?.id) {
      const paymentId = String(body.data.id);
      const pay = await mpGetPayment(paymentId);
      const status = pay.status; // approved | pending | rejected | etc.

      const deviceId = paymentToDevice.get(paymentId);
      if (deviceId) {
        notifyDevice(deviceId, { payment_id: paymentId, status });
      } else {
        console.warn('[webhook] deviceId não encontrado para payment', paymentId);
      }
    }

    res.sendStatus(200);
  } catch (e) {
    console.error('[webhook] erro', e.response?.data || e.message);
    res.sendStatus(500);
  }
});

app.listen(PORT, () => {
  console.log(`Backend rodando na porta ${PORT}`);
});
