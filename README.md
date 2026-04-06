# PayNow Kiosk Demo

Minimal React + Node.js demo for a custom Stripe PayNow QR flow suitable for a kiosk or photobooth.

## What it does

- Lets the user select how many prints to buy
- Charges `SGD 1.00` per print
- Creates a Stripe `PaymentIntent` with `paynow`
- Confirms the payment client-side with `handleActions: false`
- Displays the raw PayNow QR code in the React UI
- Polls Stripe every 3 seconds for payment status
- Cancels the payment after 5 minutes and resets the kiosk
- Shows an `alert()` on success where you can later call your printer code

## Project layout

- `client/`: React kiosk UI built with Vite
- `server/`: Express backend that talks to Stripe

## Stripe setup

1. In your Stripe Dashboard, turn on `PayNow` under `Settings` > `Payment methods`.
2. Go to `Developers` > `API keys`.
3. Turn on `Test mode`.
4. Copy:
   - `Publishable key` starting with `pk_test_`
   - `Secret key` starting with `sk_test_`
5. Copy `.env.example` to `.env` and paste those keys in.

Official Stripe docs used for this sample:

- https://docs.stripe.com/payments/paynow
- https://docs.stripe.com/payments/paynow/accept-a-payment?payment-ui=direct-api
- https://docs.stripe.com/js
- https://docs.stripe.com/keys

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

Then open `http://localhost:5173`.

## Environment variables

```bash
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
PORT=4242
CLIENT_URL=http://localhost:5173
```

## Notes

- Use test keys for this demo, not live keys.
- The demo uses polling, not webhooks.
- The sample stores `kiosk_id` and `order_id` in Stripe metadata.
- The UI times out after 5 minutes even though Stripe PayNow QR codes remain valid for 1 hour.
