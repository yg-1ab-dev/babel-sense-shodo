// Cloudflare Worker — only API endpoints used by this app.
// Required Worker secrets/bindings:
//   GEMINI_API_KEY    = Google AI Studio API key (secret)
//   STRIPE_SECRET_KEY = Stripe restricted/secret key (secret)
// Optional variable:
//   STRIPE_PAYMENT_LINK_ID = payment link ID (plink_...) to bind verification to one link.
//
// Configure the Stripe Payment Link's after-payment redirect as:
//   https://YOUR_DOMAIN/?session_id={CHECKOUT_SESSION_ID}
// A bare ?unlocked=true is deliberately NOT trusted.
// Serve the static files and this Worker on the SAME origin (route /api/* to this Worker).
// No permissive CORS headers are sent; cross-origin API use is intentionally unsupported.

const GEMINI_MODEL = "gemini-2.5-flash";
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 8;
const rateBuckets = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

// Basic per-isolate IP rate limiting. Cloudflare may run multiple isolates;
// this is intentionally lightweight, not a globally shared quota system.
function rateLimited(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start >= WINDOW_MS) {
    rateBuckets.set(ip, { start: now, count: 1 });
    if (rateBuckets.size > 5000) {
      for (const [key, value] of rateBuckets) {
        if (now - value.start >= WINDOW_MS) rateBuckets.delete(key);
      }
    }
    return false;
  }
  bucket.count += 1;
  return bucket.count > MAX_REQUESTS_PER_WINDOW;
}

function cleanText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function extractText(payload) {
  return payload?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("") || "";
}

function parseModelJson(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  return JSON.parse(cleaned);
}

function validateResult(value) {
  if (!value || typeof value !== "object") return false;
  if (typeof value.kanji_name !== "string" || [...value.kanji_name].length < 1 || [...value.kanji_name].length > 4) return false;
  if (typeof value.romaji_reading !== "string" || value.romaji_reading.length > 80) return false;
  if (!Array.isArray(value.meanings) || value.meanings.length < 1 || value.meanings.length > 4) return false;
  if (!value.meanings.every(item =>
    item && typeof item.kanji === "string" && typeof item.meaning === "string" &&
    typeof item.explanation === "string"
  )) return false;
  return ["motto_ja", "motto_en", "sns_bio"].every(key =>
    typeof value[key] === "string" && value[key].length > 0 && value[key].length <= 700
  );
}

async function generate(request, env) {
  const ip = clientIp(request);
  if (rateLimited(ip)) return json({ error: "Too many requests. Please wait a minute and try again." }, 429);
  if (!env.GEMINI_API_KEY) return json({ error: "The name service is not configured yet." }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Invalid request." }, 400);
  const name = cleanText(body.name, 80);
  const vibe = cleanText(body.vibe, 180);
  if (!name) return json({ error: "Please enter your name." }, 400);

  const prompt = `You are a culturally careful Japanese naming and copywriting assistant for BABEL SENSE.
Create a meaningful, aesthetically pleasing Japanese Kanji name inspired by the user's name and optional vibe.
User name: ${JSON.stringify(name)}
Vibe keywords: ${JSON.stringify(vibe || "open-minded, authentic")}
Rules:
- Return a natural creative Japanese name of 1 to 3 Kanji characters, not a forced literal transliteration.
- Choose a plausible Japanese reading and provide accurate Hepburn romaji with macrons where appropriate.
- Be transparent that this is a creative name interpretation, not a legal name or guaranteed traditional name.
- Provide one meaning entry per Kanji, explaining its nuance in clear, respectful English.
- Create a short, natural Japanese motto and faithful English translation.
- Create a concise, tasteful English SNS bio that includes the Kanji name and its meaning.
- Avoid claims about the user's identity, personality, or cultural heritage that are not supported by their input.
Return ONLY valid JSON with exactly this schema:
{
 "kanji_name":"...",
 "romaji_reading":"...",
 "meanings":[{"kanji":"...","meaning":"...","explanation":"..."}],
 "motto_ja":"...",
 "motto_en":"...",
 "sns_bio":"..."
}`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
  let upstream;
  try {
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.8, responseMimeType: "application/json" }
      })
    });
  } catch {
    return json({ error: "The name service is temporarily unavailable." }, 502);
  }
  if (!upstream.ok) {
    return json({ error: "The name service could not complete your request. Please try again." }, 502);
  }
  try {
    const modelText = extractText(await upstream.json());
    const result = parseModelJson(modelText);
    if (!validateResult(result)) throw new Error("Invalid model response");
    return json(result);
  } catch {
    return json({ error: "We couldn't prepare a reliable result. Please try again." }, 502);
  }
}

async function verifyStripeSession(request, env) {
  if (rateLimited(clientIp(request))) return json({ error: "Too many verification attempts. Please wait a minute and try again." }, 429);
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PAYMENT_LINK_ID) return json({ error: "Payment verification is not fully configured." }, 503);
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") || "";
  const purchaseRef = url.searchParams.get("purchase_ref") || "";
  if (!/^cs_(test_|live_)?[A-Za-z0-9_]+$/.test(sessionId) || !/^[a-f0-9]{48}$/.test(purchaseRef)) {
    return json({ error: "A valid checkout session is required." }, 400);
  }

  let stripeResponse;
  try {
    stripeResponse = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { "Authorization": `Bearer ${env.STRIPE_SECRET_KEY}` }
    });
  } catch {
    return json({ error: "Could not verify payment with Stripe." }, 502);
  }
  if (!stripeResponse.ok) return json({ error: "Payment session could not be verified." }, 403);

  const session = await stripeResponse.json();
  const correctLink = session.payment_link === env.STRIPE_PAYMENT_LINK_ID;
  const correctBrowser = session.client_reference_id === purchaseRef;
  const paid = session.payment_status === "paid" &&
    session.currency === "usd" &&
    session.amount_subtotal === 399 &&
    correctLink && correctBrowser;

  if (!paid) return json({ paid: false, error: "Payment has not been confirmed for this artwork." }, 403);
  return json({ paid: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/generate" && request.method === "POST") return generate(request, env);
    if (url.pathname === "/api/verify-session" && request.method === "GET") return verifyStripeSession(request, env);
    return json({ error: "Not found." }, 404);
  }
};
