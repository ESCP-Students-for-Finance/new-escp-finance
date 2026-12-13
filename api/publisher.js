/* global process, Buffer */
import crypto from 'crypto';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { InferenceClient } from '@huggingface/inference';

const DEFAULT_HF_PARSE_MODELS = [
  'Qwen/Qwen2.5-72B-Instruct:fastest',
  'meta-llama/Llama-3.3-70B-Instruct:fastest',
  'deepseek-ai/DeepSeek-V3:fastest',
];
const DEFAULT_GEMINI_PARSE_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
];
const DEFAULT_GEMINI_IMAGE_MODELS = [
  'gemini-3.1-flash-image',
  'gemini-3-pro-image',
  'gemini-2.5-flash-image',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isTransientError = (err) => {
  const status = err?.status;
  const msg = String(err?.message || err);
  return (
    [429, 500, 502, 503, 504].includes(status) ||
    /503|429|overloaded|high demand|unavailable|try again|timeout|ECONNRESET/i.test(msg)
  );
};
const extractJsonObject = (text) => {
  const trimmed = String(text || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const cleaned = trimmed.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    return JSON.parse(match ? match[0] : cleaned);
  }
};
const DEFAULT_GITHUB_REPO = 'ESCP-Students-for-Finance/new-escp-finance';
const DEFAULT_BASE_BRANCH = 'main';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_TEXT_LENGTH = 120_000;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB max per uploaded image
const MAX_FIGURES = 10;
const MAX_BLOCKS = 120;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_LOGIN_FAILURES = 5;
const ALLOWED_BLOCK_TYPES = new Set([
  'lead', 'heading', 'paragraph', 'table', 'figure', 'quote', 'stats', 'progress', 'byline', 'references',
]);

// --- Origin allowlist -------------------------------------------------------
const normalizeOrigin = (v) => {
  const s = String(v || '').trim().replace(/\/+$/, '');
  if (!s) return null;
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
};

const allowedOrigins = () => {
  const fromEnv = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  const site = normalizeOrigin(process.env.VITE_SITE_URL || process.env.SITE_URL);
  const prod = normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  const vercel = normalizeOrigin(process.env.VERCEL_URL);
  const local = !process.env.VERCEL
    ? ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173']
    : [];
  return [
    ...fromEnv,
    site,
    prod,
    vercel,
    'https://escpstudentsforfinance.vercel.app',
    'https://new-escp-finance.vercel.app',
    ...local,
  ].filter(Boolean);
};

const isAllowedOrigin = (origin) =>
  Boolean(origin) && allowedOrigins().some((o) => origin === o);

// --- Best-effort rate limiting ----------------------------------------------
const hits = new Map();
const authFailures = new Map();

const clientIp = (req) =>
  (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
  req.socket?.remoteAddress ||
  'unknown';

const isRateLimited = (store, key, windowMs, max) => {
  const now = Date.now();
  const recent = (store.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length === 0) store.delete(key);
  else store.set(key, recent);
  return recent.length >= max;
};

const recordHit = (store, key, windowMs) => {
  const now = Date.now();
  const recent = (store.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  store.set(key, recent);
  if (store.size > 5000) store.clear();
  return recent.length;
};

const checkLimit = (store, key, windowMs, max) =>
  recordHit(store, key, windowMs) > max;

// --- Passphrase & Stateless HMAC Session Token ------------------------------
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();

const verifyPassword = (candidate) => {
  const expected = process.env.PUBLISHER_PASSWORD;
  if (!expected || typeof candidate !== 'string' || !candidate) return false;
  return crypto.timingSafeEqual(sha256(candidate), sha256(expected));
};

// Domain-separated HMAC signing key so the raw password is never used directly as the HMAC key
const getSigningKey = () => {
  const raw = process.env.PUBLISHER_SESSION_SECRET || process.env.PUBLISHER_PASSWORD || '';
  if (!raw) return null;
  return crypto.createHash('sha256').update(`escp-publisher-session-v1:${raw}`).digest();
};

const signToken = () => {
  const key = getSigningKey();
  const payload = Buffer.from(
    JSON.stringify({ exp: Date.now() + SESSION_TTL_MS, v: 1 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${sig}`;
};

const verifyToken = (token) => {
  const key = getSigningKey();
  if (!key || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed.v === 1 && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
};

const getBearerToken = (req) => {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
};

const parseBody = (req) => {
  if (!req?.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body;
};

// --- Date & Slug helpers ----------------------------------------------------
const getIsoWeek = (date) => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
};

const formatDisplayDate = (date) =>
  date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const slugify = (input) =>
  String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);

// --- Open-source / OpenAI-compatible JSON parsing (HF Router / Groq / OpenRouter)
async function tryOpenAiCompatibleParse(endpoint, apiKey, model, prompt, extraHeaders = {}) {
  const send = async (useJsonFormat) => {
    const payload = {
      model,
      temperature: 0.2,
      max_tokens: 8192,
      messages: [
        { role: 'system', content: 'Return ONLY a single valid JSON object matching the requested schema. No markdown fences or extra commentary.' },
        { role: 'user', content: prompt },
      ],
    };
    if (useJsonFormat) {
      payload.response_format = { type: 'json_object' };
    }
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(payload),
    });
  };

  let resp = await send(true);
  // Some open-source router backends reject response_format=json_object with 400/422; retry cleanly without it
  if (resp.status === 400 || resp.status === 422) {
    resp = await send(false);
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${model} (${resp.status}): ${errText.slice(0, 160)}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error(`${model} returned empty content`);
  return extractJsonObject(content);
}

// --- Action: Fast AI Editorial Metadata Enrichment (~1-2s, ~180 output tokens)
// Full document structure (all paragraphs, tables, figures, references) is already extracted
// deterministically from the .docx HTML in 50ms on the client; this endpoint ONLY generates
// the polished title, lead deck, excerpt, category, slug, and tailored 16:9 cover prompt.
async function handleEnrich(body) {
  const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const cfApiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const hfToken = process.env.HF_TOKEN;
  const groqKey = process.env.GROQ_API_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!cfAccountId && !hfToken && !groqKey && !openRouterKey && !apiKey) {
    return {
      status: 500,
      json: { error: 'No AI provider key configured.' },
    };
  }

  const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';
  const sampleText = typeof body.sampleText === 'string' ? body.sampleText.trim().slice(0, 4500) : '';
  const now = new Date();
  const currentYear = now.getFullYear();

  const prompt = `You are the senior digital editor for "ESCP Students for Finance".
Given this article's raw title and opening excerpt, return ONLY a compact JSON object with polished editorial metadata.

RULES:
1. "title": Polish the FULL raw headline cleanly (fix grammar/typos like "in order to Rebuilding" -> "to Rebuild", NEVER drop the first half or any company names, and keep exact spellings like "Insmed" or "Sanofi").
2. "lead": Crisp, natural sentence-case 1-sentence editorial deck summarizing the core financial thesis (18-30 words, NOT all-caps).
3. "excerpt": Crisp 1-2 sentence summary (140-220 characters) for article cards and LinkedIn link previews.
4. "category": Pick the single best match from: "M&A", "Healthcare & M&A", "Healthcare & Pharma", "Tech & Capital Markets", "Equities", "Geopolitics & Markets", "Banking & Workforce", "Private Markets & Secondaries", "Aerospace & Capital Markets", "Crypto & Stablecoins", "Macroeconomics".
5. "slug": Clean lowercase hyphenated URL slug ending in "-${currentYear}" (max 64 chars).
6. "coverPrompt": Rich visual description for an AI image generator (16:9 editorial magazine cover photograph, Financial Times / Bloomberg Businessweek style, deep midnight navy #051C2C and warm champagne gold #C5A059 accents, dramatic industry-specific architecture or visual metaphor, high contrast, strictly NO text, NO words, NO logos, NO watermarks).

Return ONLY valid JSON:
{
  "title": "string",
  "lead": "string",
  "excerpt": "string",
  "category": "string",
  "slug": "string",
  "coverPrompt": "string"
}

RAW TITLE: ${rawTitle}
ARTICLE OPENING:
${sampleText}`;

  const finalize = (meta, modelUsed) => ({
    status: 200,
    json: {
      meta: {
        title: typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : rawTitle,
        lead: typeof meta.lead === 'string' ? meta.lead.trim() : '',
        excerpt: typeof meta.excerpt === 'string' ? meta.excerpt.trim() : '',
        category: typeof meta.category === 'string' ? meta.category.trim() : 'M&A',
        slug: slugify(meta.slug || meta.title || rawTitle || `article-${currentYear}`),
        coverPrompt: typeof meta.coverPrompt === 'string' ? meta.coverPrompt.trim() : '',
      },
      modelUsed,
    },
  });

  const errors = [];

  // 0. Cloudflare Workers AI (free 10,000 neurons/day — Llama 3.3 70B FP8 Fast)
  if (cfAccountId && cfApiToken) {
    const cfTextModel = process.env.CLOUDFLARE_PARSE_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    try {
      const meta = await tryOpenAiCompatibleParse(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAccountId)}/ai/v1/chat/completions`,
        cfApiToken,
        cfTextModel,
        prompt
      );
      return finalize(meta, `cloudflare:${cfTextModel.split('/').pop()}`);
    } catch (err) {
      errors.push(`cf: ${String(err.message).slice(0, 120)}`);
    }
  }

  if (groqKey) {
    const groqModel = process.env.GROQ_PARSE_MODEL || 'llama-3.3-70b-versatile';
    try {
      const meta = await tryOpenAiCompatibleParse(
        'https://api.groq.com/openai/v1/chat/completions',
        groqKey,
        groqModel,
        prompt
      );
      return finalize(meta, `groq:${groqModel}`);
    } catch (err) {
      errors.push(`groq: ${String(err.message).slice(0, 120)}`);
    }
  }

  if (hfToken) {
    const customHfParse = process.env.HF_PARSE_MODEL ? [process.env.HF_PARSE_MODEL.trim()] : [];
    const hfModels = [...new Set([...customHfParse, ...DEFAULT_HF_PARSE_MODELS])];
    for (const modelName of hfModels) {
      try {
        const meta = await tryOpenAiCompatibleParse(
          'https://router.huggingface.co/v1/chat/completions',
          hfToken,
          modelName,
          prompt
        );
        return finalize(meta, `hf:${modelName.replace(/:fastest$/, '')}`);
      } catch (err) {
        errors.push(`hf:${modelName}: ${String(err.message).slice(0, 120)}`);
      }
    }
  }

  if (openRouterKey) {
    const orModel = process.env.OPENROUTER_PARSE_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
    try {
      const meta = await tryOpenAiCompatibleParse(
        'https://openrouter.ai/api/v1/chat/completions',
        openRouterKey,
        orModel,
        prompt,
        { 'HTTP-Referer': `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || 'escpstudentsforfinance.vercel.app'}`, 'X-Title': 'ESCP Finance Publisher' }
      );
      return finalize(meta, `openrouter:${orModel}`);
    } catch (err) {
      errors.push(`openrouter: ${String(err.message).slice(0, 120)}`);
    }
  }

  if (apiKey) {
    const genAI = new GoogleGenerativeAI(apiKey);
    const customParse = process.env.GEMINI_PARSE_MODEL ? [process.env.GEMINI_PARSE_MODEL.trim()] : [];
    const geminiModels = [...new Set([...customParse, ...DEFAULT_GEMINI_PARSE_MODELS])];
    for (const modelName of geminiModels) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        });
        const result = await model.generateContent(prompt);
        const meta = extractJsonObject(result.response.text());
        return finalize(meta, modelName);
      } catch (err) {
        errors.push(`${modelName}: ${String(err?.message || err).slice(0, 120)}`);
      }
    }
  }

  return {
    status: 503,
    json: { error: 'AI metadata enrichment temporarily unavailable.', details: errors },
  };
}

// --- Action: Parse uploaded document (Open-Source First -> Gemini Backup) ---
async function handleParse(body) {
  const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const cfApiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const hfToken = process.env.HF_TOKEN;
  const groqKey = process.env.GROQ_API_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!cfAccountId && !hfToken && !groqKey && !openRouterKey && !apiKey) {
    return {
      status: 500,
      json: { error: 'No AI provider key configured (set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN, HF_TOKEN, GROQ_API_KEY, OPENROUTER_API_KEY, or GEMINI_API_KEY).' },
    };
  }

  const rawText = typeof body.rawText === 'string' ? body.rawText.trim() : '';
  const rawHtml = typeof body.rawHtml === 'string' ? body.rawHtml.trim() : '';
  const extractedFigures = Array.isArray(body.extractedFigures) ? body.extractedFigures : [];
  const sourceInput = rawHtml || rawText;

  if (!sourceInput || sourceInput.length < 40) {
    return { status: 400, json: { error: 'Please provide article text or upload a document with content.' } };
  }
  if (sourceInput.length > MAX_TEXT_LENGTH) {
    return { status: 400, json: { error: 'Document is too large (max 120,000 characters).' } };
  }

  const now = new Date();
  const todayDisplay = formatDisplayDate(now);
  const todayIso = now.toISOString().slice(0, 10);
  const currentWeek = String(getIsoWeek(now)).padStart(2, '0');
  const currentYear = now.getFullYear();

  const figureSummary = extractedFigures.length
    ? `\nExtracted embedded figures present in the document (referenced in the text/HTML via [[FIGURE_1]], [[FIGURE_2]], etc.):\n${extractedFigures
        .map((f, i) => `- [[FIGURE_${i + 1}]]: filename="${f.filename || `figure-${i + 1}.png`}", alt="${f.alt || ''}"`)
        .join('\n')}`
    : '\nNo embedded figures were extracted from the file.';

  const prompt = `You are the senior digital editor for "ESCP Students for Finance", a student-run institutional finance publication.
Convert the uploaded article draft below into a clean, publication-ready JSON object matching our website schema.

CRITICAL RULES:
1. Preserve ALL analytical substance, paragraphs, numbers, tables, figures, and reference URLs from the author's draft. DO NOT summarize or omit paragraphs.
2. Fix only obvious spelling/grammar typos (e.g., "in order to Rebuilding" -> "to Rebuild", "manly driven" -> "mainly driven") while keeping the author's exact tone and facts intact.
3. Choose the most fitting category from: "M&A", "Healthcare & M&A", "Healthcare & Pharma", "Tech & Capital Markets", "Equities", "Geopolitics & Markets", "Banking & Workforce", "Private Markets & Secondaries", "Aerospace & Capital Markets", "Crypto & Stablecoins", "Macroeconomics".
4. Create a crisp 1-2 sentence "excerpt" (130-230 characters) for article cards and LinkedIn link previews.
5. For "slug", create a concise lowercase hyphenated URL slug ending with "-${currentYear}" (e.g. "sanofi-insmed-41bn-acquisition-${currentYear}").
6. For "series", default to "Market Momentum | Week ${currentWeek}" unless the document explicitly mentions another series.
7. For "date", use "${todayDisplay}" and "publishedAt" as "${todayIso}" unless the document explicitly specifies a publication date.
8. Extract the author name(s) from lines like "Written by ..." (without the "Written by" prefix). Also include a final { "type": "byline", "text": "Written by ..." } block right before References if present.
9. Convert every table into a block: { "type": "table", "title": "...", "header": ["Col1", ...], "rows": [["val1", ...]], "caption": "Source: ..." }.
10. Whenever you encounter a marker like [[FIGURE_1]], emit a block: { "type": "figure", "figureIndex": 1, "alt": "descriptive alt text", "caption": "Figure 1. ...", "source": "Source: ..." } placed right where the figure appears (attach any immediately following "Figure X." / "Source:" lines as caption/source instead of duplicating them as paragraphs).
11. Convert the References / Sources section into a single block: { "type": "references", "heading": "References", "items": [{ "url": "https://...", "label": "https://..." }] }. Preserve EVERY URL verbatim.
12. Start "blocks" with a { "type": "lead", "text": "..." } block (an uppercase or punchy editorial deck/subtitle summarizing the headline, matching our house style), followed by "heading", "paragraph", "table", "figure", "quote", "byline", and "references" blocks in natural document order.
13. Write a detailed "coverPrompt" for an AI editorial cover image generator: institutional Financial Times / Bloomberg Businessweek style, 16:9 widescreen, deep midnight navy (#051C2C) and refined gold (#C5A059) accents, high contrast (works in grayscale and color), directly inspired by the article's industry/deal, strictly NO text, NO words, NO logos, NO watermarks.
${figureSummary}

Return ONLY valid JSON matching this exact shape:
{
  "title": "string",
  "excerpt": "string",
  "category": "string",
  "series": "string",
  "author": "string",
  "date": "string",
  "publishedAt": "YYYY-MM-DD",
  "slug": "string",
  "coverPrompt": "string",
  "blocks": [
    { "type": "lead", "text": "string" },
    { "type": "heading", "text": "string" },
    { "type": "paragraph", "text": "string" },
    { "type": "table", "title": "string", "header": ["string"], "rows": [["string"]], "caption": "string" },
    { "type": "figure", "figureIndex": 1, "alt": "string", "caption": "string", "source": "string" },
    { "type": "quote", "text": "string", "author": "string" },
    { "type": "byline", "text": "string" },
    { "type": "references", "heading": "References", "items": [{ "url": "string", "label": "string" }] }
  ]
}

UPLOADED ARTICLE DRAFT:
${sourceInput}`;

  const finalizeParsed = (parsed, modelUsed) => {
    parsed.slug = slugify(parsed.slug || parsed.title || `article-${currentYear}`);
    if (!parsed.date) parsed.date = todayDisplay;
    if (!parsed.publishedAt) parsed.publishedAt = todayIso;
    if (!parsed.series) parsed.series = `Market Momentum | Week ${currentWeek}`;
    if (!Array.isArray(parsed.blocks)) parsed.blocks = [];
    return { status: 200, json: { article: parsed, modelUsed } };
  };

  const errors = [];

  // 0. Cloudflare Workers AI (free 10,000 neurons/day — Llama 3.3 70B FP8 Fast)
  if (cfAccountId && cfApiToken) {
    const cfTextModel = process.env.CLOUDFLARE_PARSE_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    try {
      const parsed = await tryOpenAiCompatibleParse(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAccountId)}/ai/v1/chat/completions`,
        cfApiToken,
        cfTextModel,
        prompt
      );
      return finalizeParsed(parsed, `cloudflare:${cfTextModel.split('/').pop()}`);
    } catch (err) {
      errors.push(`cf: ${String(err.message).slice(0, 120)}`);
    }
  }

  // 1. Optional Groq (ultra-fast open-source Llama 3.3 70B)
  if (groqKey) {
    const groqModel = process.env.GROQ_PARSE_MODEL || 'llama-3.3-70b-versatile';
    try {
      const parsed = await tryOpenAiCompatibleParse(
        'https://api.groq.com/openai/v1/chat/completions',
        groqKey,
        groqModel,
        prompt
      );
      return finalizeParsed(parsed, `groq:${groqModel}`);
    } catch (err) {
      errors.push(`groq: ${String(err.message).slice(0, 140)}`);
    }
  }

  // 2. Open-source LLMs via Hugging Face Inference Router (Qwen 2.5 72B -> Llama 3.3 70B -> DeepSeek V3)
  if (hfToken) {
    const customHfParse = process.env.HF_PARSE_MODEL ? [process.env.HF_PARSE_MODEL.trim()] : [];
    const hfModels = [...new Set([...customHfParse, ...DEFAULT_HF_PARSE_MODELS])];
    for (const modelName of hfModels) {
      try {
        const parsed = await tryOpenAiCompatibleParse(
          'https://router.huggingface.co/v1/chat/completions',
          hfToken,
          modelName,
          prompt
        );
        return finalizeParsed(parsed, `hf:${modelName.replace(/:fastest$/, '')}`);
      } catch (err) {
        errors.push(`hf:${modelName}: ${String(err.message).slice(0, 140)}`);
      }
    }
  }

  // 3. Optional OpenRouter (open-source models fallback)
  if (openRouterKey) {
    const orModel = process.env.OPENROUTER_PARSE_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
    try {
      const parsed = await tryOpenAiCompatibleParse(
        'https://openrouter.ai/api/v1/chat/completions',
        openRouterKey,
        orModel,
        prompt,
        { 'HTTP-Referer': `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || 'escpstudentsforfinance.vercel.app'}`, 'X-Title': 'ESCP Finance Publisher' }
      );
      return finalizeParsed(parsed, `openrouter:${orModel}`);
    } catch (err) {
      errors.push(`openrouter: ${String(err.message).slice(0, 140)}`);
    }
  }

  // 4. Gemini backup (3.8 Flash -> 3.5 Flash-Lite -> 3.6 Flash -> 2.5 fallbacks)
  if (apiKey) {
    const genAI = new GoogleGenerativeAI(apiKey);
    const customParse = process.env.GEMINI_PARSE_MODEL ? [process.env.GEMINI_PARSE_MODEL.trim()] : [];
    const geminiModels = [...new Set([...customParse, ...DEFAULT_GEMINI_PARSE_MODELS])];

    for (const modelName of geminiModels) {
      const model = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      });

      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const result = await model.generateContent(prompt);
          const text = result.response.text();
          const parsed = extractJsonObject(text);
          return finalizeParsed(parsed, modelName);
        } catch (err) {
          const msg = String(err?.message || err);
          errors.push(`${modelName} (try ${attempt}): ${msg.slice(0, 140)}`);
          if (!isTransientError(err)) {
            break;
          }
          if (attempt < 2) {
            await sleep(1000);
          }
        }
      }
    }
  }

  console.error('All AI parse models failed:', errors);
  return {
    status: 503,
    json: {
      error: 'AI parsing models are temporarily unavailable.',
      transient: true,
      details: errors,
    },
  };
}

// --- Action: Generate AI Editorial Cover Image ------------------------------
async function tryGeminiImageModel(apiKey, modelName, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['IMAGE', 'TEXT'],
        imageConfig: { aspectRatio: '16:9' },
      },
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${modelName} (${resp.status}): ${errText.slice(0, 200)}`);
  }
  const data = await resp.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p?.inlineData?.data);
  if (!imgPart) {
    throw new Error(`${modelName} returned no image data`);
  }
  const mime = imgPart.inlineData.mimeType || 'image/png';
  return {
    imageDataUrl: `data:${mime};base64,${imgPart.inlineData.data}`,
    mimeType: mime,
    modelUsed: modelName,
  };
}

async function tryHuggingFaceFlux(hfToken, modelName, prompt) {
  const hf = new InferenceClient(hfToken);
  const isSchnell = /schnell/i.test(modelName);
  const parameters = isSchnell
    ? { width: 1280, height: 720, num_inference_steps: 4 }
    : { width: 1280, height: 720 };

  const imageDataUrl = await hf.textToImage(
    {
      model: modelName,
      inputs: prompt,
      provider: 'auto',
      parameters,
    },
    { outputType: 'dataUrl' }
  );

  if (typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:image/')) {
    throw new Error(`hf:${modelName} returned unexpected image format`);
  }

  const mimeMatch = imageDataUrl.match(/^data:(image\/[^;]+);/);
  return {
    imageDataUrl,
    mimeType: mimeMatch ? mimeMatch[1] : 'image/jpeg',
    modelUsed: `hf:${modelName}`,
  };
}

async function tryCloudflareFlux(accountId, apiToken, modelName, prompt) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelName}`;
  const isFlux = /flux/i.test(modelName);
  const body = isFlux
    ? { prompt, steps: 4 }
    : { prompt, width: 1024, height: 576 };

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`cf:${modelName} (${resp.status}): ${errText.slice(0, 180)}`);
  }

  const contentType = resp.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await resp.json();
    const b64 = data?.result?.image || data?.image;
    if (!b64) {
      const msg = data?.errors?.[0]?.message || 'missing image field in JSON response';
      throw new Error(`cf:${modelName}: ${msg}`);
    }
    return {
      imageDataUrl: `data:image/jpeg;base64,${b64}`,
      mimeType: 'image/jpeg',
      modelUsed: `cloudflare:${modelName}`,
    };
  }

  // Binary PNG/JPEG image response (e.g. SDXL)
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length < 1024) {
    throw new Error(`cf:${modelName} returned invalid image buffer`);
  }
  const mime = contentType.startsWith('image/') ? contentType.split(';')[0] : 'image/png';
  return {
    imageDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    mimeType: mime,
    modelUsed: `cloudflare:${modelName}`,
  };
}

async function handleGenerateCover(body) {
  const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const cfApiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const apiKey = process.env.GEMINI_API_KEY;
  const hfToken = process.env.HF_TOKEN;

  if (!cfAccountId && !cfApiToken && !apiKey && !hfToken) {
    return {
      status: 500,
      json: { error: 'No image provider configured (set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN, HF_TOKEN, or GEMINI_API_KEY).' },
    };
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const excerpt = typeof body.excerpt === 'string' ? body.excerpt.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : 'Finance';
  const customPrompt = typeof body.customPrompt === 'string' ? body.customPrompt.trim() : '';

  const basePrompt =
    customPrompt ||
    `Editorial magazine cover photograph for a financial analysis article about "${title}" (${category}). ${excerpt}. Dramatic architectural or industry-specific visual metaphor, deep midnight navy (#051C2C) tones with refined warm gold (#C5A059) lighting accents, Financial Times and Bloomberg Businessweek visual journalism aesthetic, ultra-crisp high-contrast composition that looks striking in both monochrome grayscale and full color.`;

  const finalPrompt = `${basePrompt} Strictly NO text, NO words, NO letters, NO numbers, NO logos, NO watermarks. 16:9 widescreen composition.`;

  const errors = [];
  const attempts = [];

  // 1. Cloudflare Workers AI (FREE 10,000 neurons/day, no credit card — FLUX.1-schnell + SDXL)
  if (cfAccountId && cfApiToken) {
    const cfModels = [
      process.env.CLOUDFLARE_IMAGE_MODEL?.trim(),
      '@cf/black-forest-labs/flux-1-schnell',
      '@cf/stabilityai/stable-diffusion-xl-base-1.0',
    ].filter(Boolean);
    for (const m of [...new Set(cfModels)]) {
      attempts.push(() => tryCloudflareFlux(cfAccountId, cfApiToken, m, finalPrompt));
    }
  }

  // 2. Open-source FLUX via Hugging Face Inference (if HF_TOKEN has credits/PRO)
  if (hfToken) {
    const customHf = process.env.HF_IMAGE_MODEL ? [process.env.HF_IMAGE_MODEL.trim()] : [];
    const hfModels = [
      ...new Set([...customHf, 'black-forest-labs/FLUX.1-schnell', 'stabilityai/stable-diffusion-xl-base-1.0']),
    ];
    for (const m of hfModels) {
      attempts.push(() => tryHuggingFaceFlux(hfToken, m, finalPrompt));
    }
  }

  // 3. Latest Gemini native image models (requires billing on Google AI Studio)
  if (apiKey) {
    const customImg = process.env.GEMINI_IMAGE_MODEL ? [process.env.GEMINI_IMAGE_MODEL.trim()] : [];
    const geminiImgModels = [...new Set([...customImg, ...DEFAULT_GEMINI_IMAGE_MODELS])];
    for (const m of geminiImgModels) {
      attempts.push(() => tryGeminiImageModel(apiKey, m, finalPrompt));
    }
  }

  for (const attempt of attempts) {
    try {
      const result = await attempt();
      return {
        status: 200,
        json: {
          ...result,
          promptUsed: basePrompt,
        },
      };
    } catch (err) {
      errors.push(err.message);
    }
  }

  console.error('All image generation models failed:', errors);
  return {
    status: 502,
    json: {
      error:
        'AI cover generation requires a free Cloudflare Workers AI token (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN — 10,000 free neurons/day for FLUX.1, no credit card) or a billed Gemini/HF account. You can also upload a cover image manually below.',
      details: errors,
    },
  };
}

// --- Action: Commit Article + Images to GitHub & Open Pull Request ----------
async function githubFetch(path, token, options = {}) {
  const resp = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'escp-finance-publisher',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = data?.message || `GitHub API error ${resp.status}`;
    throw new Error(`${msg} (${path})`);
  }
  return data;
}

// Validate raster image magic bytes (PNG, JPEG, WebP, AVIF) to prevent smuggling HTML/SVG/JS as images
const hasValidImageMagicBytes = (buf) => {
  if (!buf || buf.length < 12) return false;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true;
  // AVIF / HEIF: ....ftyp
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  return false;
};

const stripDataUrl = (input) => {
  if (typeof input !== 'string') return { base64: '', ext: '', error: 'Missing image data.' };
  const match = input.match(/^data:image\/(png|jpeg|jpg|webp|avif);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return { base64: '', ext: '', error: 'Only PNG, JPEG, WebP, or AVIF images are allowed.' };
  }
  const ext = match[1].toLowerCase().replace('jpeg', 'jpg');
  const base64 = match[2].replace(/\s+/g, '');
  const buf = Buffer.from(base64, 'base64');
  if (buf.length > MAX_IMAGE_BYTES) {
    return { base64: '', ext: '', error: 'Image exceeds the 2 MB size limit.' };
  }
  if (!hasValidImageMagicBytes(buf)) {
    return { base64: '', ext: '', error: 'File contents do not match a valid raster image.' };
  }
  return { base64, ext, error: null };
};

const sanitizeReferenceUrl = (raw) => {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
};

const safeFilename = (name, fallback) => {
  const cleaned = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '');
  return cleaned || fallback;
};

async function handlePublish(body) {
  const ghToken = (process.env.GITHUB_TOKEN2 || process.env.GITHUB_VERCEL2 || process.env.GITHUB_TOKEN || '').trim();
  if (!ghToken) {
    return {
      status: 500,
      json: {
        error:
          'GITHUB_TOKEN2 / GITHUB_TOKEN is not configured in Vercel environment variables.',
      },
    };
  }

  const repoFull = (process.env.GITHUB_REPO || DEFAULT_GITHUB_REPO).trim();
  const baseBranch = (process.env.GITHUB_BASE_BRANCH || DEFAULT_BASE_BRANCH).trim();
  const [owner, repo] = repoFull.split('/');
  if (!owner || !repo) {
    return { status: 500, json: { error: 'Invalid GITHUB_REPO format (expected owner/repo).' } };
  }

  const article = body.article;
  if (!article || typeof article !== 'object') {
    return { status: 400, json: { error: 'Missing article payload.' } };
  }

  const slug = slugify(article.slug || article.title);
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { status: 400, json: { error: 'Invalid article slug.' } };
  }

  if (!article.title || !article.excerpt || !article.author || !Array.isArray(article.blocks) || article.blocks.length === 0) {
    return { status: 400, json: { error: 'Article must include title, excerpt, author, and at least one content block.' } };
  }

  if (article.blocks.length > MAX_BLOCKS) {
    return { status: 400, json: { error: `Article exceeds maximum of ${MAX_BLOCKS} sections.` } };
  }

  // Prepare files to commit
  const files = [];

  // 1. Cover image
  let coverPublicPath = '';
  if (body.coverImageDataUrl) {
    const { base64, ext, error } = stripDataUrl(body.coverImageDataUrl);
    if (error || !base64) {
      return { status: 400, json: { error: error || 'Invalid cover image data.' } };
    }
    const coverRepoPath = `public/articles/${slug}/cover.${ext}`;
    coverPublicPath = `/articles/${slug}/cover.${ext}`;
    files.push({ path: coverRepoPath, content: base64, encoding: 'base64' });
  } else {
    return { status: 400, json: { error: 'Please generate or upload a cover image before publishing.' } };
  }

  // 2. Embedded figures (map figureIndex or dataUrl -> public/articles/<slug>/figure-N.<ext>)
  const figureInputs = Array.isArray(body.figures) ? body.figures.slice(0, MAX_FIGURES) : [];
  const figurePathByIndex = new Map();

  for (let idx = 0; idx < figureInputs.length; idx++) {
    const fig = figureInputs[idx];
    if (!fig?.dataUrl) continue;
    const { base64, ext, error } = stripDataUrl(fig.dataUrl);
    if (error || !base64) {
      return { status: 400, json: { error: `Invalid chart image #${idx + 1}: ${error}` } };
    }
    const figNum = fig.figureIndex || idx + 1;
    const filename = safeFilename(fig.filename, `figure-${figNum}.${ext}`).replace(/\.[a-z0-9]+$/i, '') + `.${ext}`;
    const repoPath = `public/articles/${slug}/${filename}`;
    const publicPath = `/articles/${slug}/${filename}`;
    files.push({ path: repoPath, content: base64, encoding: 'base64' });
    figurePathByIndex.set(figNum, publicPath);
  }

  // Normalize & strictly sanitize blocks (allowlist types, safe URLs, local figure paths only)
  const normalizedBlocks = [];
  for (let idx = 0; idx < article.blocks.length; idx++) {
    const block = article.blocks[idx];
    if (!block || typeof block !== 'object' || !ALLOWED_BLOCK_TYPES.has(block.type)) continue;

    if (block.type === 'figure') {
      let src = '';
      if (block.figureIndex && figurePathByIndex.has(block.figureIndex)) {
        src = figurePathByIndex.get(block.figureIndex);
      } else if (typeof block.src === 'string' && block.src.startsWith('data:image/')) {
        const { base64, ext, error } = stripDataUrl(block.src);
        if (error || !base64) {
          return { status: 400, json: { error: `Invalid inline image: ${error}` } };
        }
        const repoPath = `public/articles/${slug}/inline-${idx + 1}.${ext}`;
        src = `/articles/${slug}/inline-${idx + 1}.${ext}`;
        files.push({ path: repoPath, content: base64, encoding: 'base64' });
      } else if (typeof block.src === 'string' && block.src.startsWith(`/articles/${slug}/`)) {
        src = block.src;
      }
      if (!src) continue;
      normalizedBlocks.push({
        type: 'figure',
        src,
        alt: String(block.alt || '').slice(0, 300),
        caption: String(block.caption || '').slice(0, 500),
        source: String(block.source || '').slice(0, 500),
      });
      continue;
    }

    if (block.type === 'references') {
      const safeItems = (Array.isArray(block.items) ? block.items : [])
        .map((item) => {
          const rawUrl = typeof item === 'string' ? item : item?.url;
          const url = sanitizeReferenceUrl(rawUrl);
          const label = String((typeof item === 'string' ? item : item?.label) || url).trim().slice(0, 300);
          return url || label ? { url, label } : null;
        })
        .filter(Boolean);
      if (safeItems.length > 0) {
        normalizedBlocks.push({
          type: 'references',
          heading: String(block.heading || 'Sources').slice(0, 80),
          items: safeItems,
        });
      }
      continue;
    }

    normalizedBlocks.push(block);
  }

  const finalArticleJson = {
    slug,
    title: article.title.trim(),
    excerpt: article.excerpt.trim(),
    category: (article.category || 'M&A').trim(),
    series: (article.series || '').trim(),
    author: article.author.trim(),
    date: (article.date || formatDisplayDate(new Date())).trim(),
    publishedAt: article.publishedAt || new Date().toISOString().slice(0, 10),
    image: coverPublicPath,
    blocks: normalizedBlocks,
  };

  files.push({
    path: `src/content/articles/${slug}.json`,
    content: JSON.stringify(finalArticleJson, null, 2) + '\n',
    encoding: 'utf-8',
  });

  try {
    // Step 1: Get latest commit SHA on base branch
    const baseRef = await githubFetch(`/repos/${owner}/${repo}/git/ref/heads/${baseBranch}`, ghToken);
    const baseCommitSha = baseRef.object.sha;
    const baseCommit = await githubFetch(`/repos/${owner}/${repo}/git/commits/${baseCommitSha}`, ghToken);
    const baseTreeSha = baseCommit.tree.sha;

    // Step 2: Create blobs for each file
    const treeEntries = [];
    for (const file of files) {
      const blob = await githubFetch(`/repos/${owner}/${repo}/git/blobs`, ghToken, {
        method: 'POST',
        body: JSON.stringify({
          content: file.content,
          encoding: file.encoding,
        }),
      });
      treeEntries.push({
        path: file.path,
        mode: '100644',
        type: 'blob',
        sha: blob.sha,
      });
    }

    // Step 3: Create tree & commit
    const newTree = await githubFetch(`/repos/${owner}/${repo}/git/trees`, ghToken, {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries,
      }),
    });

    const newCommit = await githubFetch(`/repos/${owner}/${repo}/git/commits`, ghToken, {
      method: 'POST',
      body: JSON.stringify({
        message: `feat(articles): publish "${finalArticleJson.title}"`,
        tree: newTree.sha,
        parents: [baseCommitSha],
      }),
    });

    const mode = body.mode === 'pr' ? 'pr' : 'direct';

    if (mode === 'direct') {
      // Fast-forward base branch (main) directly so Vercel auto-deploys live in ~60 seconds
      await githubFetch(`/repos/${owner}/${repo}/git/refs/heads/${baseBranch}`, ghToken, {
        method: 'PATCH',
        body: JSON.stringify({
          sha: newCommit.sha,
          force: false,
        }),
      });

      return {
        status: 200,
        json: {
          mode: 'direct',
          branch: baseBranch,
          commitSha: newCommit.sha,
          commitUrl: `https://github.com/${owner}/${repo}/commit/${newCommit.sha}`,
          slug,
          filesCommitted: files.map((f) => f.path),
        },
      };
    }

    // PR mode: create a unique branch and open a Pull Request
    let branchName = `article/${slug}`;
    try {
      await githubFetch(`/repos/${owner}/${repo}/git/refs`, ghToken, {
        method: 'POST',
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: newCommit.sha,
        }),
      });
    } catch {
      branchName = `article/${slug}-${Date.now().toString(36)}`;
      await githubFetch(`/repos/${owner}/${repo}/git/refs`, ghToken, {
        method: 'POST',
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: newCommit.sha,
        }),
      });
    }

    const prBody = [
      `## New Article Submission`,
      ``,
      `- **Title:** ${finalArticleJson.title}`,
      `- **Author:** ${finalArticleJson.author}`,
      `- **Category:** ${finalArticleJson.category}`,
      finalArticleJson.series ? `- **Series:** ${finalArticleJson.series}` : null,
      `- **Date:** ${finalArticleJson.date}`,
      `- **URL path:** \`/articles/${slug}\``,
      ``,
      `### Excerpt`,
      `> ${finalArticleJson.excerpt}`,
      ``,
      `### Files added`,
      ...files.map((f) => `- \`${f.path}\``),
      ``,
      `---`,
      `Vercel will automatically deploy a **Preview URL** on this PR in ~1 minute. Review the live article at \`<preview-url>/articles/${slug}\`, then click **Merge pull request** to publish it to the main website.`,
    ]
      .filter((line) => line !== null)
      .join('\n');

    const pr = await githubFetch(`/repos/${owner}/${repo}/pulls`, ghToken, {
      method: 'POST',
      body: JSON.stringify({
        title: `Article: ${finalArticleJson.title}`,
        head: branchName,
        base: baseBranch,
        body: prBody,
      }),
    });

    return {
      status: 200,
      json: {
        mode: 'pr',
        prUrl: pr.html_url,
        prNumber: pr.number,
        branch: branchName,
        slug,
        filesCommitted: files.map((f) => f.path),
      },
    };
  } catch (err) {
    console.error('GitHub publish error:', err);
    return {
      status: 500,
      json: { error: `GitHub publish failed: ${err.message}` },
    };
  }
}

// --- Main Vercel Serverless Handler -----------------------------------------
export default async function handler(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  if (req.method === 'OPTIONS') {
    res.status(isAllowedOrigin(origin) ? 204 : 403).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (origin && !isAllowedOrigin(origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }

  const ip = clientIp(req);
  if (checkLimit(hits, ip, 60_000, 30)) {
    res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    return;
  }

  const body = parseBody(req);
  const action = body.action;

  // Minimal session check — never leak internal provider inventory or repo names to unauthenticated callers
  if (action === 'status') {
    res.status(200).json({
      authenticated: verifyToken(getBearerToken(req)),
    });
    return;
  }

  // Passphrase login with pre-check lockout & brute-force delay
  if (action === 'login') {
    if (!process.env.PUBLISHER_PASSWORD) {
      res.status(503).json({ error: 'Publisher sign-in is not configured.' });
      return;
    }
    if (isRateLimited(authFailures, ip, LOGIN_WINDOW_MS, MAX_LOGIN_FAILURES)) {
      res.status(429).json({ error: 'Too many failed attempts. Please wait 15 minutes and try again.' });
      return;
    }
    if (verifyPassword(body.password)) {
      authFailures.delete(ip);
      res.status(200).json({ token: signToken() });
      return;
    }
    recordHit(authFailures, ip, LOGIN_WINDOW_MS);
    await sleep(350);
    res.status(401).json({ error: 'Incorrect password.' });
    return;
  }

  // All remaining actions require a valid signed session token
  if (!verifyToken(getBearerToken(req))) {
    res.status(401).json({ error: 'Session expired or unauthorized. Please sign in again.' });
    return;
  }

  let result;
  switch (action) {
    case 'enrich':
      result = await handleEnrich(body);
      break;
    case 'parse':
      result = await handleParse(body);
      break;
    case 'generate-cover':
      result = await handleGenerateCover(body);
      break;
    case 'publish':
      result = await handlePublish(body);
      break;
    default:
      result = { status: 400, json: { error: `Unknown action: ${action}` } };
  }

  res.status(result.status).json(result.json);
}
