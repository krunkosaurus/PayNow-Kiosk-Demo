import { useEffect, useMemo, useRef, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";

const API_BASE_URL = "http://localhost:4242/api";
const POLL_INTERVAL_MS = 3000;
const KIOSK_TIMEOUT_MS = 5 * 60 * 1000;

function formatCurrency(cents, currency = "sgd") {
  return new Intl.NumberFormat("en-SG", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

function formatTimeRemaining(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export default function App() {
  const [publishableKey, setPublishableKey] = useState("");
  const [pricePerPrint, setPricePerPrint] = useState(100);
  const [currency, setCurrency] = useState("sgd");
  const [printCount, setPrintCount] = useState(1);
  const [kioskId, setKioskId] = useState("sogni-kiosk-01");
  const [orderId, setOrderId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [screen, setScreen] = useState("selection");
  const [paymentIntentId, setPaymentIntentId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [qrCodeUrl, setQrCodeUrl] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [expiresAt, setExpiresAt] = useState(null);
  const [timeRemainingMs, setTimeRemainingMs] = useState(KIOSK_TIMEOUT_MS);

  const pollIntervalRef = useRef(null);
  const timeoutIntervalRef = useRef(null);
  const stripePromise = useMemo(
    () => (publishableKey ? loadStripe(publishableKey) : null),
    [publishableKey],
  );

  const totalAmount = printCount * pricePerPrint;

  useEffect(() => {
    let ignore = false;

    async function loadConfig() {
      try {
        const response = await fetch(`${API_BASE_URL}/config`);
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Unable to load Stripe config.");
        }

        if (!ignore) {
          setPublishableKey(data.publishableKey);
          setPricePerPrint(data.pricePerPrint);
          setCurrency(data.currency);
        }
      } catch (error) {
        if (!ignore) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "Unable to load Stripe config.",
          );
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    loadConfig();

    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      stopPolling();
      stopTimeoutCountdown();
    };
  }, []);

  function stopPolling() {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }

  function stopTimeoutCountdown() {
    if (timeoutIntervalRef.current) {
      clearInterval(timeoutIntervalRef.current);
      timeoutIntervalRef.current = null;
    }
  }

  function resetFlow() {
    stopPolling();
    stopTimeoutCountdown();
    setScreen("selection");
    setSubmitting(false);
    setErrorMessage("");
    setStatusMessage("");
    setPaymentIntentId("");
    setClientSecret("");
    setQrCodeUrl("");
    setExpiresAt(null);
    setTimeRemainingMs(KIOSK_TIMEOUT_MS);
    setOrderId("");
  }

  function startTimeoutCountdown(paymentIntentIdToCancel) {
    const nextExpiry = Date.now() + KIOSK_TIMEOUT_MS;

    setExpiresAt(nextExpiry);
    setTimeRemainingMs(KIOSK_TIMEOUT_MS);

    timeoutIntervalRef.current = setInterval(async () => {
      const remaining = nextExpiry - Date.now();

      if (remaining <= 0) {
        stopTimeoutCountdown();
        stopPolling();
        setStatusMessage("Session timed out. Canceling payment...");

        try {
          await fetch(`${API_BASE_URL}/payment-intents/${paymentIntentIdToCancel}/cancel`, {
            method: "POST",
          });
        } catch (_error) {
          // Ignore cancel errors during kiosk reset.
        }

        setStatusMessage("Session expired. Returning to home screen.");
        setTimeout(() => resetFlow(), 1200);
        return;
      }

      setTimeRemainingMs(remaining);
    }, 250);
  }

  function startPolling(paymentIntentIdToPoll) {
    stopPolling();

    pollIntervalRef.current = setInterval(async () => {
      try {
        const response = await fetch(
          `${API_BASE_URL}/payment-intents/${paymentIntentIdToPoll}`,
        );
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Unable to check payment status.");
        }

        if (data.status === "succeeded") {
          stopPolling();
          stopTimeoutCountdown();
          setStatusMessage("Payment received.");
          alert("Payment successful. Trigger printer here.");
          resetFlow();
          return;
        }

        if (data.status === "canceled") {
          stopPolling();
          stopTimeoutCountdown();
          setStatusMessage("Payment canceled.");
          setTimeout(() => resetFlow(), 1200);
          return;
        }

        setStatusMessage(`Waiting for payment... Stripe status: ${data.status}`);
      } catch (error) {
        setStatusMessage(
          error instanceof Error ? error.message : "Unable to check payment status.",
        );
      }
    }, POLL_INTERVAL_MS);
  }

  async function handleStartPayment(event) {
    event.preventDefault();
    setSubmitting(true);
    setErrorMessage("");
    setStatusMessage("Creating order...");

    try {
      const stripe = await stripePromise;

      if (!stripe) {
        throw new Error("Stripe.js failed to initialize.");
      }

      const generatedOrderId = `order_${crypto.randomUUID()}`;
      const orderResponse = await fetch(`${API_BASE_URL}/orders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          printCount,
          kioskId,
          orderId: generatedOrderId,
        }),
      });
      const orderData = await orderResponse.json();

      if (!orderResponse.ok) {
        throw new Error(orderData.error || "Unable to create order.");
      }

      setOrderId(orderData.order.orderId);
      setPaymentIntentId(orderData.paymentIntentId);
      setClientSecret(orderData.clientSecret);
      setStatusMessage("Generating PayNow QR code...");

      const result = await stripe.confirmPayNowPayment(
        orderData.clientSecret,
        {
          payment_method: {
            type: "paynow",
          },
        },
        {
          handleActions: false,
        },
      );

      if (result.error) {
        throw new Error(result.error.message);
      }

      const qrCodeData = result.paymentIntent?.next_action?.paynow_display_qr_code;
      const imageUrl = qrCodeData?.image_url_png || qrCodeData?.image_url_svg;

      if (!imageUrl) {
        throw new Error("Stripe did not return a PayNow QR image.");
      }

      setScreen("qr");
      setQrCodeUrl(imageUrl);
      setStatusMessage("Scan the QR code with a supported banking app.");
      startTimeoutCountdown(orderData.paymentIntentId);
      startPolling(orderData.paymentIntentId);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Unable to start payment.",
      );
      setStatusMessage("");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancel() {
    if (!paymentIntentId) {
      resetFlow();
      return;
    }

    setStatusMessage("Canceling payment...");
    stopPolling();
    stopTimeoutCountdown();

    try {
      await fetch(`${API_BASE_URL}/payment-intents/${paymentIntentId}/cancel`, {
        method: "POST",
      });
    } catch (_error) {
      // Ignore cancel errors during local reset.
    }

    resetFlow();
  }

  if (loading) {
    return <main className="app-shell">Loading Stripe configuration...</main>;
  }

  return (
    <main className="app-shell">
      <section className="panel">
        <div className="eyebrow">Sogni Photobooth</div>
        <h1>PayNow Kiosk Demo</h1>
        <p className="lede">
          Custom PayNow QR flow for a React kiosk UI with a Node.js Stripe backend.
        </p>

        {errorMessage ? <div className="error-banner">{errorMessage}</div> : null}

        {screen === "selection" ? (
          <form className="selection-grid" onSubmit={handleStartPayment}>
            <label className="field">
              <span>Kiosk ID</span>
              <input
                value={kioskId}
                onChange={(event) => setKioskId(event.target.value)}
                placeholder="sogni-kiosk-01"
                required
              />
            </label>

            <div className="field">
              <span>Number of prints</span>
              <div className="stepper">
                <button
                  type="button"
                  onClick={() => setPrintCount((value) => Math.max(1, value - 1))}
                >
                  -
                </button>
                <strong>{printCount}</strong>
                <button
                  type="button"
                  onClick={() => setPrintCount((value) => Math.min(20, value + 1))}
                >
                  +
                </button>
              </div>
            </div>

            <div className="summary-card">
              <div className="summary-row">
                <span>Price per print</span>
                <strong>{formatCurrency(pricePerPrint, currency)}</strong>
              </div>
              <div className="summary-row">
                <span>Total</span>
                <strong>{formatCurrency(totalAmount, currency)}</strong>
              </div>
              <div className="summary-note">
                Customers will see Stripe on their banking app statement.
              </div>
            </div>

            <button className="primary-button" type="submit" disabled={submitting}>
              {submitting ? "Starting payment..." : `Pay ${formatCurrency(totalAmount, currency)}`}
            </button>
          </form>
        ) : (
          <div className="qr-layout">
            <div className="qr-card">
              <img className="qr-image" src={qrCodeUrl} alt="PayNow QR code" />
            </div>

            <div className="status-card">
              <div className="status-label">Awaiting payment</div>
              <div className="status-total">
                {formatCurrency(totalAmount, currency)} for {printCount} print
                {printCount === 1 ? "" : "s"}
              </div>
              <div className="status-meta">Kiosk: {kioskId}</div>
              <div className="status-meta">Order: {orderId}</div>
              <div className="countdown">
                Time remaining:{" "}
                <strong>
                  {expiresAt ? formatTimeRemaining(timeRemainingMs) : "05:00"}
                </strong>
              </div>
              <p className="status-message">{statusMessage}</p>
              <button className="secondary-button" type="button" onClick={handleCancel}>
                Cancel payment
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
