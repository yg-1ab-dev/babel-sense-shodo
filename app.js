// BABEL SENSE — client-side experience.
// Paste your Stripe Payment Link URL below. Never put API secrets in this file.
const STRIPE_PAYMENT_LINK_URL =
  "https://buy.stripe.com/test_5kQ5kwgaifcDbgwcOEfUQ00";
const WORKER_API_BASE =
  "https://babel-sense-shodo-api.yg-ai-company.workers.dev";
const STORAGE_KEY = "babelSenseResult";
const PURCHASE_KEY = "babelSensePurchaseRef";

const $ = (selector) => document.querySelector(selector);
const form = $("#name-form");
const generateButton = $("#generate-button");
const statusEl = $("#status");
let currentResult = null;
let currentFormat = "avatar";

$("#year").textContent = new Date().getFullYear();
const paymentLink = $("#payment-link");
const paymentLinkConfigured = /^https:\/\/buy\.stripe\.com\/(?!REPLACE_WITH_)[A-Za-z0-9_]+/.test(STRIPE_PAYMENT_LINK_URL);
if (paymentLinkConfigured) {
  paymentLink.href = STRIPE_PAYMENT_LINK_URL;
} else {
  paymentLink.removeAttribute("href");
  paymentLink.setAttribute("aria-disabled", "true");
  paymentLink.title = "Stripe Payment Link URL has not been configured.";
  paymentLink.style.opacity = "0.55";
  paymentLink.style.pointerEvents = "none";
}

function setStatus(message) { statusEl.textContent = message; }

function storageGet(key) {
  try { return localStorage.getItem(key) || sessionStorage.getItem(key); }
  catch { try { return sessionStorage.getItem(key); } catch { return null; } }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); return true; }
  catch { try { sessionStorage.setItem(key, value); return true; } catch { return false; } }
}
function getPurchaseRef() {
  let ref = storageGet(PURCHASE_KEY);
  if (!ref) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    ref = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    storageSet(PURCHASE_KEY, ref);
  }
  return ref;
}
function saveResult(result) {
  currentResult = result;
  const persisted = storageSet(STORAGE_KEY, JSON.stringify(result));
  if (paymentLinkConfigured && persisted) {
    const checkoutUrl = new URL(STRIPE_PAYMENT_LINK_URL);
    checkoutUrl.searchParams.set("client_reference_id", getPurchaseRef());
    paymentLink.href = checkoutUrl.toString();
    paymentLink.removeAttribute("aria-disabled");
    paymentLink.style.opacity = "1";
    paymentLink.style.pointerEvents = "auto";
  } else {
    paymentLink.removeAttribute("href");
    paymentLink.setAttribute("aria-disabled", "true");
    paymentLink.style.opacity = "0.55";
    paymentLink.style.pointerEvents = "none";
  }
  return persisted;
}

function loadSavedResult() {
  try {
    const raw = storageGet(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.kanji_name && parsed.meanings ? parsed : null;
  } catch { return null; }
}

function renderResult(result) {
  currentResult = result;
  $("#result-name").textContent = result.kanji_name;
  $("#result-reading").textContent = result.romaji_reading;
  const list = $("#meaning-list");
  list.replaceChildren();
  result.meanings.forEach((item) => {
    const row = document.createElement("div");
    row.className = "meaning-item";
    const glyph = document.createElement("div");
    glyph.className = "meaning-kanji";
    glyph.textContent = item.kanji;
    const copy = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = item.meaning;
    const description = document.createElement("p");
    description.textContent = item.explanation;
    copy.append(title, description);
    row.append(glyph, copy);
    list.append(row);
  });
  $("#motto-ja").textContent = result.motto_ja;
  $("#motto-en").textContent = result.motto_en;
  $("#bio-text").textContent = result.sns_bio;
  $("#result-section").classList.remove("hidden");
  $("#result-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = $("#name").value.trim();
  const vibe = $("#vibe").value.trim();
  if (!name) return;
  generateButton.disabled = true;
  generateButton.querySelector("span").textContent = "Creating your name…";
  setStatus("Finding the right words and Kanji…");
  try {
    const response = await fetch(`${WORKER_API_BASE}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, vibe })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not create your name. Please try again.");
    const persisted = saveResult(data);
    renderResult(data);
    setStatus(persisted ? "" : "Your browser blocked local storage. The free result is shown, but checkout is disabled because your result cannot be safely restored after payment.");
  } catch (error) {
    setStatus(error.message || "Something went wrong. Please try again.");
  } finally {
    generateButton.disabled = false;
    generateButton.querySelector("span").textContent = "Create my Japanese name";
  }
});

$("#copy-bio").addEventListener("click", async () => {
  if (!currentResult) return;
  try {
    await navigator.clipboard.writeText(currentResult.sns_bio);
    $("#copy-bio").textContent = "Copied ✓";
    setTimeout(() => $("#copy-bio").textContent = "Copy bio", 1800);
  } catch { setStatus("Copy is unavailable in this browser."); }
});

$("#share-x").addEventListener("click", () => {
  if (!currentResult) return;
  const text = `My Japanese Kanji name is ${currentResult.kanji_name} (${currentResult.romaji_reading}).${currentResult.motto_en} — Discover yours with BABEL SENSE.`;
  window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
});

// Stripe Payment Link should redirect to: https://YOUR_DOMAIN/?session_id={CHECKOUT_SESSION_ID}
// The Worker verifies the Checkout Session with Stripe before artwork is unlocked.
// Do not trust a bare ?unlocked=true query parameter.
async function verifyReturnPayment() {
  const params = new URLSearchParams(location.search);
  const sessionId = params.get("session_id");
  // A bare ?unlocked=true is never proof of payment.
  if (!sessionId) return;
  const saved = loadSavedResult();
  if (!saved) {
    setStatus("Your saved name was not found on this device. Please create it again after confirming your payment.");
    return;
  }
  setStatus("Confirming your payment securely…");
  try {
    const purchaseRef = storageGet(PURCHASE_KEY);
    if (!purchaseRef) throw new Error("This purchase cannot be matched to the browser that started it. Please contact support with your receipt.");
    const response = await fetch(`${WORKER_API_BASE}/api/verify-session?session_id=${
