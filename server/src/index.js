import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Stripe from "stripe";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const app = express();
const port = Number(process.env.PORT || 4242);
const clientUrl = process.env.CLIENT_URL || "http://localhost:5173";
const secretKey = process.env.STRIPE_SECRET_KEY;
const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY;

if (!secretKey) {
  throw new Error("Missing STRIPE_SECRET_KEY in .env");
}

if (!publishableKey) {
  throw new Error("Missing STRIPE_PUBLISHABLE_KEY in .env");
}

const stripe = new Stripe(secretKey);
const PRICE_PER_PRINT = 100;

app.use(
  cors({
    origin: clientUrl,
  }),
);
app.use(express.json());

function sanitizePrintQuantity(input) {
  const value = Number.parseInt(input, 10);

  if (!Number.isFinite(value) || value < 1 || value > 20) {
    return null;
  }

  return value;
}

app.get("/api/config", (_req, res) => {
  res.json({
    publishableKey,
    pricePerPrint: PRICE_PER_PRINT,
    currency: "sgd",
  });
});

app.post("/api/orders", async (req, res) => {
  try {
    const { printCount, kioskId, orderId } = req.body ?? {};
    const sanitizedPrintCount = sanitizePrintQuantity(printCount);

    if (!sanitizedPrintCount) {
      return res.status(400).json({
        error: "printCount must be an integer between 1 and 20.",
      });
    }

    if (!kioskId || typeof kioskId !== "string") {
      return res.status(400).json({
        error: "kioskId is required.",
      });
    }

    const resolvedOrderId =
      typeof orderId === "string" && orderId.trim().length > 0
        ? orderId.trim()
        : `order_${crypto.randomUUID()}`;

    const amount = sanitizedPrintCount * PRICE_PER_PRINT;

    const paymentIntent = await stripe.paymentIntents.create({
      amount,
      currency: "sgd",
      payment_method_types: ["paynow"],
      payment_method_data: {
        type: "paynow",
      },
      metadata: {
        kiosk_id: kioskId.trim(),
        order_id: resolvedOrderId,
        print_count: String(sanitizedPrintCount),
      },
    });

    return res.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      order: {
        orderId: resolvedOrderId,
        kioskId: kioskId.trim(),
        printCount: sanitizedPrintCount,
        amount,
        currency: paymentIntent.currency,
      },
    });
  } catch (error) {
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Unable to create order.",
    });
  }
});

app.get("/api/payment-intents/:paymentIntentId", async (req, res) => {
  try {
    const paymentIntent = await stripe.paymentIntents.retrieve(
      req.params.paymentIntentId,
    );

    return res.json({
      id: paymentIntent.id,
      status: paymentIntent.status,
      amount: paymentIntent.amount,
      currency: paymentIntent.currency,
      metadata: paymentIntent.metadata,
    });
  } catch (error) {
    return res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : "Unable to retrieve payment status.",
    });
  }
});

app.post("/api/payment-intents/:paymentIntentId/cancel", async (req, res) => {
  try {
    const paymentIntent = await stripe.paymentIntents.cancel(
      req.params.paymentIntentId,
    );

    return res.json({
      id: paymentIntent.id,
      status: paymentIntent.status,
    });
  } catch (error) {
    return res.status(500).json({
      error:
        error instanceof Error ? error.message : "Unable to cancel payment.",
    });
  }
});

app.listen(port, () => {
  console.log(`PayNow demo server listening on http://localhost:${port}`);
});
