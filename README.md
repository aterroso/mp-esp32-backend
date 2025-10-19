
# Backend Mercado Pago + MQTT (Render.com)

Este backend cria pagamentos **Pix** via Mercado Pago, recebe **webhooks** de confirmação e publica o status em um tópico **MQTT** para o ESP32 liberar o relé. Há também um endpoint-esqueleto para pagamentos via **máquina Point** (cartão).

## Endpoints
- `POST /api/payments/pix` → body: `{ "amount": 5.00, "description": "Café", "deviceId": "esp32-01" }`
- `POST /api/payments/card` → body: `{ "amount": 5.00, "description": "Café", "deviceId": "esp32-01", "pos_id": "POINT123" }` (esqueleto)
- `POST /webhook` → configurado no painel do Mercado Pago
- `GET /health` → verificação

## Variáveis de ambiente (.env)
Veja `.env.example` e configure em Produção (Render.com):
- `MP_ACCESS_TOKEN`
- `BASE_URL` (URL pública do backend, usada no webhook do Pix)
- `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD`, `MQTT_TOPIC_PREFIX`
- `PORT`

## Deploy no Render (passo a passo)
1. Crie um repositório no GitHub e suba esta pasta `backend/`.
2. No Render.com → **New → Web Service** → conecte seu GitHub → selecione o repo.
3. Build command: `npm install` — Start command: `npm start`.
4. Configure as **Environment Variables** conforme `.env.example`.
5. Aguarde a URL pública, por ex: `https://seuapp.onrender.com`.
6. No **Mercado Pago → Webhooks**, cadastre `https://seuapp.onrender.com/webhook`.
7. Teste com `curl`:
   ```bash
   curl -X POST https://seuapp.onrender.com/api/payments/pix      -H "Content-Type: application/json"      -d '{"amount":5.00,"description":"Teste Pix","deviceId":"esp32-01"}'
   ```
   O retorno contém `payment_id`, `status`, `qr_txt` e `qr_b64`.

## Observações
- Troque o mapa em memória por um **banco** (SQLite/Redis/Postgres) em produção.
- **Valide a assinatura** do webhook do Mercado Pago (X-Signature) antes de confiar no corpo.
- Para **Point/cartão**, ajuste `mpCreatePointOrder` conforme a documentação da sua região/conta.
