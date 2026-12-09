const GEMINI_MODEL = "gemini-2.5-flash";
const ALLOWED_ORIGIN = "https://yg-1ab-dev.github.io";

// 短時間連打制限（1分あたり最大3回）
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 3;

// 同一IPあたりの日次上限（1日最大15回）
const MAX_REQUESTS_PER_IP_PER_DAY = 15;

// サイト全体の1日あたり上限（月1,000円ラインを意識したペース配分：1日最大120回）
const MAX_TOTAL_REQUESTS_PER_DAY = 120;

// リクエストボディの最大バイト数（16KB）
const MAX_BODY_BYTES = 16 * 1024;

// 出力トークンの上限
const MAX_OUTPUT_TOKENS = 1200;

const minuteBuckets = new Map();
let dayKey = currentDayKey();
let totalDayCount = 0;
let ipDayBuckets = new Map();

function currentDayKey() {
  return new Date().toISOString().slice(0, 10);
}

function rollDayIfNeeded() {
  const today = currentDayKey();
  if (today !== dayKey) {
    dayKey = today;
    totalDayCount = 0;
    ipDayBuckets = new Map();
  }
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders(request)
    }
  });
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function checkLimits(ip) {
  rollDayIfNeeded();
  const now = Date.now();

  // 1. 全体の1日上限チェック
  if (totalDayCount >= MAX_TOTAL_REQUESTS_PER_DAY) {
    return { allowed: false, message: "Daily generation limit reached. Please try again tomorrow." };
  }

  // 2. 分単位の連打チェック
  const minBucket = minuteBuckets.get(ip);
  if (!minBucket || now - minBucket.start >= WINDOW_MS) {
    minuteBuckets.set(ip, { start: now, count: 1 });
    if (minuteBuckets.size > 5000) {
      for (const [key, value] of minuteBuckets) {
        if (now - value.start >= WINDOW_MS) minuteBuckets.delete(key);
      }
    }
  } else {
    minBucket.count += 1;
    if (minBucket.count > MAX_REQUESTS_PER_WINDOW) {
      return { allowed: false, message: "Too many requests. Please wait a minute and try again." };
    }
  }

  // 3. 同一IPの1日上限チェック
  const currentIpDay = ipDayBuckets.get(ip) || 0;
  if (currentIpDay >= MAX_REQUESTS_PER_IP_PER_DAY) {
    return { allowed: false, message: "Daily limit reached for this connection. Please try again tomorrow." };
  }

  // すべて通過したらカウントを加算
  totalDayCount += 1;
  ipDayBuckets.set(ip, currentIpDay + 1);
  return { allowed: true };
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
  const contentLength = Number(request.headers.get("Content-Length") || "0");
  if (contentLength > MAX_BODY_BYTES) {
    return json(request, { error: "Request body too large." }, 413);
  }

  const ip = clientIp(request);
  const limitCheck = checkLimits(ip);
  if (!limitCheck.allowed) {
    return json(request, { error: limitCheck.message }, 429);
  }

  if (!env.GEMINI_API_KEY) {
    return json(request, { error: "The name service is not configured yet." }, 503);
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return json(request, { error: "Invalid request." }, 400);
  }
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return json(request, { error: "Request body too large." }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return json(request, { error: "Invalid request." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json(request, { error: "Invalid request." }, 400);
  }

  const name = cleanText(body.name, 80);
  const vibe = cleanText(body.vibe, 180);
  if (!name) {
    return json(request, { error: "Please enter your name." }, 400);
  }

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
        generationConfig: {
          temperature: 0.8,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseMimeType: "application/json"
        }
      })
    });
  } catch (err) {
    return json(request, { error: `Fetch failed: ${err?.message || "unknown"}` }, 502);
  }

  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => "");
    return json(request, { error: `Gemini HTTP ${upstream.status}: ${errText.slice(0, 240)}` }, 502);
  }

  let rawJson;
  try {
    rawJson = await upstream.json();
  } catch {
    return json(request, { error: "Gemini response was not valid JSON." }, 502);
  }

  try {
    const modelText = extractText(rawJson);
    const result = parseModelJson(modelText);
    if (!validateResult(result)) {
      return json(request, { error: `Validation failed: ${JSON.stringify(result).slice(0, 200)}` }, 502);
    }
    return json(request, result);
  } catch (err) {
    return json(request, { error: `Parse/format error: ${err?.message || "unknown"}` }, 502);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request)
      });
    }
    const url = new URL(request.url);
    if (url.pathname === "/api/generate" && request.method === "POST") {
      return generate(request, env);
    }
    return json(request, { error: "Not found." }, 404);
  }
};
