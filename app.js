// BABEL SENSE — client-side experience.
// Paste your Stripe Payment Link URL below. Never put API secrets in this file.
const STRIPE_PAYMENT_LINK_URL =
  "https://buy.stripe.com/test_5kQ5kwgaifcDbgwcOEfUQ00";
const WORKER_API_BASE =
  "https://babel-sense-shodo-api.yg-ai-company.workers.dev";
const STORAGE_KEY = "babelSenseResult";
const PURCHASE_KEY = "babelSensePurchaseRef";
const UNLOCK_KEY = "babelSenseUnlocked";

const $ = (selector) => document.querySelector(selector);
const form = $("#name-form");
const generateButton = $("#generate-button");
const statusEl = $("#status");
let currentResult = null;
let currentFormat = "avatar";
let currentStyle = "washi";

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

function saveUnlockRecord(sessionId, purchaseRef, result) {
  if (!result || !result.kanji_name) return false;
  const payload = {
    unlocked: true,
    sessionId: sessionId || "",
    purchaseRef: purchaseRef || "",
    kanji_name: result.kanji_name,
    romaji_reading: result.romaji_reading || "",
    unlockedAt: new Date().toISOString()
  };
  return storageSet(UNLOCK_KEY, JSON.stringify(payload));
}

function loadUnlockRecord() {
  try {
    const raw = storageGet(UNLOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.unlocked === true && parsed.kanji_name ? parsed : null;
  } catch { return null; }
}

function isResultUnlocked(result) {
  if (!result || !result.kanji_name) return false;
  const unlock = loadUnlockRecord();
  if (!unlock) return false;
  const currentRef = storageGet(PURCHASE_KEY) || "";
  const refMatches = !unlock.purchaseRef || !currentRef || unlock.purchaseRef === currentRef;
  return refMatches && unlock.kanji_name === result.kanji_name;
}

function ensureReopenArtButton() {
  const unlockCard = $(".unlock-card");
  if (!unlockCard || $("#reopen-art-button")) return;

  const btn = document.createElement("button");
  btn.id = "reopen-art-button";
  btn.type = "button";
  btn.className = "button button-outline hidden";
  btn.style.marginTop = "0.75rem";
  btn.textContent = "Open your unlocked artwork";
  btn.addEventListener("click", async () => {
    if (!currentResult || !isResultUnlocked(currentResult)) return;
    await openArtStudio({ scroll: true });
  });
  paymentLink.insertAdjacentElement("afterend", btn);
}

function syncUnlockUi(result) {
  ensureReopenArtButton();
  const reopenBtn = $("#reopen-art-button");
  if (!reopenBtn) return;
  if (isResultUnlocked(result)) {
    reopenBtn.classList.remove("hidden");
  } else {
    reopenBtn.classList.add("hidden");
  }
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
  syncUnlockUi(result);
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
  syncUnlockUi(result);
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
  const text = `My Japanese Kanji name is ${currentResult.kanji_name} (${currentResult.romaji_reading}). ${currentResult.motto_en} — Discover yours with BABEL SENSE.`;
  window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
});

function ensureStyleControls() {
  const artSection = $("#art-section");
  const formatControls = artSection?.querySelector(".art-controls");
  if (!artSection || !formatControls || $("#style-controls")) return;

  const styleWrap = document.createElement("div");
  styleWrap.id = "style-controls";
  styleWrap.className = "art-controls";
  styleWrap.setAttribute("role", "group");
  styleWrap.setAttribute("aria-label", "Artwork style");
  styleWrap.style.marginTop = "0.5rem";

  const styles = [
    { id: "washi", label: "Washi" },
    { id: "dark", label: "Dark Ink" }
  ];

  styles.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = item.id === currentStyle ? "format-button active" : "format-button";
    btn.dataset.style = item.id;
    btn.textContent = item.label;
    btn.addEventListener("click", () => {
      styleWrap.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      drawArtwork(currentFormat, item.id);
    });
    styleWrap.append(btn);
  });

  formatControls.insertAdjacentElement("afterend", styleWrap);
}

async function openArtStudio({ scroll = true } = {}) {
  ensureStyleControls();
  $("#result-section").classList.add("hidden");
  $("#art-section").classList.remove("hidden");
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  drawArtwork(currentFormat, currentStyle);
  if (scroll) {
    $("#art-section").scrollIntoView({ behavior: "smooth" });
  }
}

// Stripe Payment Link should redirect to: https://YOUR_DOMAIN/?session_id={CHECKOUT_SESSION_ID}
// The Worker verifies the Checkout Session with Stripe before artwork is unlocked.
// Do not trust a bare ?unlocked=true query parameter.
async function verifyReturnPayment() {
  const params = new URLSearchParams(location.search);
  const sessionId = params.get("session_id");
  // A bare ?unlocked=true is never proof of payment.
  if (!sessionId) {
    const saved = loadSavedResult();
    if (saved && isResultUnlocked(saved)) {
      currentResult = saved;
      syncUnlockUi(saved);
      await openArtStudio({ scroll: false });
      setStatus("Restored your unlocked artwork on this browser.");
    }
    return;
  }
  const saved = loadSavedResult();
  if (!saved) {
    setStatus("Your saved name was not found on this device. Please create it again or contact yg.aicompany@proton.me with your Stripe receipt.");
    return;
  }
  setStatus("Confirming your payment securely…");
  try {
    const purchaseRef = storageGet(PURCHASE_KEY);
    if (!purchaseRef) throw new Error("This purchase cannot be matched to the browser that started it. Please contact yg.aicompany@proton.me with your receipt.");
    const response = await fetch(`${WORKER_API_BASE}/api/verify-session?session_id=${encodeURIComponent(sessionId)}&purchase_ref=${encodeURIComponent(purchaseRef)}`);
    const data = await response.json();
    if (!response.ok || data.paid !== true) throw new Error(data.error || "Payment could not be verified.");
    saveUnlockRecord(sessionId, purchaseRef, saved);
    history.replaceState({}, "", location.pathname + location.hash);
    await openArtStudio({ scroll: true });
    setStatus("");
  } catch (error) {
    setStatus(error.message || "Payment verification failed. Please contact yg.aicompany@proton.me with your Stripe receipt.");
  }
}

function seededNoise(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function getPalette(style) {
  if (style === "dark") {
    return {
      bg: "#151716",
      grain: "rgba(235,230,220,0.04)",
      wash: "rgba(116,158,138,0.14)",
      border: "rgba(244,241,234,0.16)",
      ghostInk: "rgba(244,241,234,0.11)",
      mainInk: "#F4F1EA",
      reading: "#B6BEB9",
      motto: "#9EC2B0",
      sealStroke: "#E06D56",
      sealFill: "#E06D56",
      footer: "#9BA09D"
    };
  }
  return {
    bg: "#FAF8F5",
    grain: "rgba(90,82,68,0.055)",
    wash: "rgba(74,107,93,0.10)",
    border: "rgba(38,38,38,0.12)",
    ghostInk: "rgba(31,36,33,0.10)",
    mainInk: "#262626",
    reading: "#6E7370",
    motto: "#4A6B5D",
    sealStroke: "#C45C48",
    sealFill: "#C45C48",
    footer: "#8A8C85"
  };
}

function drawArtwork(format = currentFormat, style = currentStyle) {
  if (!currentResult) return;
  currentFormat = format;
  currentStyle = style;
  const palette = getPalette(style);

  const canvas = $("#art-canvas");
  const ctx = canvas.getContext("2d");
  const width = 1080;
  const height = format === "avatar" ? 1080 : 1920;
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle grain: restrained and deterministic for a consistent downloadable image.
  const random = seededNoise(style === "dark" ? 20261210 : 20261209);
  for (let i = 0; i < 21000; i++) {
    const x = random() * width, y = random() * height;
    const alpha = random() * 0.85;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = palette.grain;
    ctx.fillRect(x, y, 1 + random() * 2, 1);
  }
  ctx.globalAlpha = 1;

  // Soft ink wash accent.
  const wash = ctx.createRadialGradient(width * .78, height * .22, 5, width * .78, height * .22, width * .42);
  wash.addColorStop(0, palette.wash);
  wash.addColorStop(1, "rgba(74,107,93,0)");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.strokeRect(54, 54, width - 108, height - 108);

  const centerY = format === "avatar" ? height * .48 : height * .44;
  const chars = [...currentResult.kanji_name];
  const maxFont = format === "avatar" ? 250 : 270;
  const fontSize = Math.min(maxFont, 690 / Math.max(chars.length, 1));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `500 ${fontSize}px "Shippori Mincho", "Noto Serif JP", serif`;

  // A few translucent offset impressions evoke hand-applied sumi ink.
  chars.forEach((char, index) => {
    const x = width / 2 + (index - (chars.length - 1) / 2) * (fontSize * 1.05);
    ctx.fillStyle = palette.ghostInk;
    ctx.fillText(char, x + 3, centerY + 4);
    ctx.fillStyle = palette.mainInk;
    ctx.fillText(char, x, centerY);
  });

  ctx.fillStyle = palette.reading;
  ctx.font = '500 25px Inter, sans-serif';
  ctx.letterSpacing = "7px";
  ctx.fillText(currentResult.romaji_reading.toUpperCase(), width / 2, centerY + (format === "avatar" ? 205 : 240));

  ctx.fillStyle = palette.motto;
  ctx.font = '500 29px "Shippori Mincho", serif';
  ctx.fillText(currentResult.motto_ja, width / 2, format === "avatar" ? height * .79 : height * .75);

  // Small tasteful vermilion hanko-inspired seal.
  const stampX = width * .79, stampY = height * (format === "avatar" ? .79 : .75);
  ctx.save();
  ctx.translate(stampX, stampY);
  ctx.rotate(-0.045);
  ctx.strokeStyle = palette.sealStroke;
  ctx.lineWidth = 7;
  ctx.strokeRect(-37, -37, 74, 74);
  ctx.fillStyle = palette.sealFill;
  ctx.font = '600 43px "Shippori Mincho", serif';
  ctx.fillText("心", 0, 2);
  ctx.restore();

  ctx.fillStyle = palette.footer;
  ctx.font = '500 16px Inter, sans-serif';
  ctx.letterSpacing = "5px";
  ctx.fillText("BABEL SENSE", width / 2, height - 86);
}

function buildDownloadFilename() {
  const rawKanji = (currentResult?.kanji_name || "kanji")
    .trim()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "-");
  const safeKanji = rawKanji || "kanji";
  return `babel-sense-${safeKanji}-${currentFormat}-${currentStyle}.png`;
}

document.querySelectorAll(".format-button").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".format-button").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    drawArtwork(button.dataset.format, currentStyle);
  });
});

$("#download-art").addEventListener("click", () => {
  const canvas = $("#art-canvas");
  canvas.toBlob((blob) => {
    if (!blob) { setStatus("The artwork could not be prepared. Please try again."); return; }
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = buildDownloadFilename();
    link.href = objectUrl;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // iOS Safari may preview the PNG instead of honoring the download attribute.
    // The opened image can be saved using Share → Save Image.
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) window.open(objectUrl, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }, "image/png");
});

(async function init() {
  ensureStyleControls();
  ensureReopenArtButton();
  const saved = loadSavedResult();
  if (saved) renderResult(saved);
  await verifyReturnPayment();
})();
