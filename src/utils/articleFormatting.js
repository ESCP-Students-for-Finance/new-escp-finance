// Shared editorial formatting helpers for clean paragraph rhythm and readable hyperlinked sources.

const DOMAIN_NAMES = {
  'reuters.com': 'Reuters',
  'bloomberg.com': 'Bloomberg',
  'ft.com': 'Financial Times',
  'wsj.com': 'The Wall Street Journal',
  'cnbc.com': 'CNBC',
  'finance.yahoo.com': 'Yahoo Finance',
  'yahoo.com': 'Yahoo',
  'investing.com': 'Investing.com',
  'fortune.com': 'Fortune',
  'nbcnews.com': 'NBC News',
  'bbc.com': 'BBC News',
  'bbc.co.uk': 'BBC News',
  'economist.com': 'The Economist',
  'breakingviews.com': 'Reuters Breakingviews',
  'fiercepharma.com': 'Fierce Pharma',
  'tradingview.com': 'TradingView',
  'it.tradingview.com': 'TradingView',
  'sec.gov': 'SEC EDGAR',
  'fda.gov': 'U.S. FDA',
  'ema.europa.eu': 'European Medicines Agency (EMA)',
  'bankingsupervision.europa.eu': 'ECB Banking Supervision',
  'ecb.europa.eu': 'European Central Bank',
  'bancaditalia.it': "Banca d'Italia",
  'imf.org': 'International Monetary Fund (IMF)',
  'bis.org': 'Bank for International Settlements',
  'worldbank.org': 'World Bank',
  'oecd.org': 'OECD',
  'eia.gov': 'U.S. EIA',
  'iea.org': 'International Energy Agency (IEA)',
  'opec.org': 'OPEC',
  'anthropic.com': 'Anthropic',
  'sanofi.com': 'Sanofi',
  'investor.insmed.com': 'Insmed Investor Relations',
  'annualreport.insmed.com': 'Insmed Annual Report',
  'insmed.com': 'Insmed',
  'pfizer.com': 'Pfizer',
  'news.abbvie.com': 'AbbVie',
  'abbvie.com': 'AbbVie',
  'news.bms.com': 'Bristol Myers Squibb',
  'bms.com': 'Bristol Myers Squibb',
  'news.medtronic.com': 'Medtronic',
  'medtronic.com': 'Medtronic',
  'jnj.com': 'Johnson & Johnson',
  'whitecase.com': 'White & Case',
  'aoshearman.com': 'A&O Shearman',
  'bper.it': 'BPER Banca',
  'leonardo.com': 'Leonardo',
  'nvidia.com': 'NVIDIA',
  'nvidianews.nvidia.com': 'NVIDIA Newsroom',
  'milanofinanza.it': 'Milano Finanza',
  'ilsole24ore.com': 'Il Sole 24 Ore',
  'teleborsa.it': 'Teleborsa',
  'soldionline.it': 'SoldiOnline',
  'retailbankerinternational.com': 'Retail Banker International',
  'investopedia.com': 'Investopedia',
  'barrons.com': "Barron's",
  'marketwatch.com': 'MarketWatch',
  'morningstar.com': 'Morningstar',
  'spglobal.com': 'S&P Global',
  'moodys.com': "Moody's",
  'fitchratings.com': 'Fitch Ratings',
  'mckinsey.com': 'McKinsey & Company',
  'goldmansachs.com': 'Goldman Sachs',
  'jpmorgan.com': 'J.P. Morgan',
  'credit-agricole.com': 'Crédit Agricole',
  'gruppo.bancobpm.it': 'Banco BPM',
  'bancobpm.it': 'Banco BPM',
  'bankofamerica.com': 'Bank of America',
  'newsroom.bankofamerica.com': 'Bank of America',
  'treasury.gov': 'U.S. Treasury',
  'federalreserve.gov': 'Federal Reserve',
  'occ.gov': 'OCC',
  'tesla.com': 'Tesla',
  'spacex.com': 'SpaceX',
  'techcrunch.com': 'TechCrunch',
  'theverge.com': 'The Verge',
  'theinformation.com': 'The Information',
  'apnews.com': 'Associated Press',
  'theguardian.com': 'The Guardian',
  'nytimes.com': 'The New York Times',
  'forbes.com': 'Forbes',
  'businessinsider.com': 'Business Insider',
  'politico.eu': 'POLITICO Europe',
  'defensenews.com': 'Defense News',
  'janes.com': 'Janes',
  'baesystems.com': 'BAE Systems',
  'gov.uk': 'UK Government',
  'europa.eu': 'European Union',
  'ec.europa.eu': 'European Commission',
  'nato.int': 'NATO',
  'statista.com': 'Statista',
  'wikipedia.org': 'Wikipedia',
  'en.wikipedia.org': 'Wikipedia',
};

const ACRONYMS = new Set([
  'ai', 'ipo', 'sec', 'fda', 'ema', 'ecb', 'imf', 'oecd', 'eia', 'iea', 'opec', 'nato',
  'us', 'uk', 'eu', 'gdp', 'cpi', 'fed', 'fomc', 'eps', 'ebit', 'ebitda', 'rote', 'roe',
  'ma', 'm&a', 'aml', 'esg', 'ceo', 'cfo', 'cto', 'coo', 'pe', 'vc', 'ib', 'etf', 'sp',
  'bms', 'jnj', 'bper', 'bpso', 'bpm', 'tim', 'gcap', 'idv', 'opas', 'gn', 'eqt', 'glp',
  'tpip', 'mac', 'dmd', 'als', 'pah', 'dpp1', 'emtn', 'edgar', 's1', 'usdt', 'btc', 'usd',
  'eur', 'chf', 'gbp', 'jpy', 'bofa', 'ubs', 'citi', 'jpm', 'gs', 'blk', 'lvmh', 'nvidia',
  'tsmc', 'asml', 'gev', 'wbd', 'q1', 'q2', 'q3', 'q4', '10k', '10q', '8k', 'defa14a',
]);

const SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or',
  'over', 'per', 'the', 'to', 'up', 'vs', 'with',
]);

function titleCaseSlug(rawSlug) {
  let slug = decodeURIComponent(String(rawSlug || ''))
    .replace(/\.(html?|aspx?|php|pdf)$/i, '')
    .replace(/^stocktwits:[a-z0-9]+:\d+-/i, '')
    .replace(/-\d{6,}$/, '') // strip trailing numeric article IDs (e.g. -5047163, -153400845)
    .replace(/-[a-f0-9]{8,}$/i, '') // strip trailing hex hashes (WSJ/FT)
    .replace(/-rcna\d+$/i, '')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/^\d{4}-\d{2}-\d{2}-/, '')
    .replace(/^factbox/, 'Factbox: ')
    .replace(/[_]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!slug || slug.length < 4 || /^[a-f0-9\s]+$/i.test(slug)) return '';

  const words = slug.split(' ');
  return words
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (lower === 'sanofis' || lower === 'sanofi s') return "Sanofi's";
      if (lower === 'anthropics') return "Anthropic's";
      if (lower === 'us41bn' || lower === 'usd41bn') return '$41bn';
      if (lower === '41b') return '$41B';
      if (lower === '41') return '41';
      if (/^\d+(?:b|bn|m|tn)$/i.test(lower)) return `$${lower.toUpperCase()}`;
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      if (idx > 0 && idx < words.length - 1 && SMALL_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ')
    .replace(/\bSanofi S\b/g, "Sanofi's")
    .replace(/\bAnthropic S\b/g, "Anthropic's")
    .replace(/\bPfizer S\b/g, "Pfizer's")
    .replace(/\bInsmed S\b/g, "Insmed's")
    .replace(/\bNvidia S\b/g, "NVIDIA's")
    .replace(/\bTesla S\b/g, "Tesla's")
    .replace(/\bAo Shearman\b/g, 'A&O Shearman')
    .replace(/\bBofa\b/g, 'BofA')
    .replace(/\bS 1\b/g, 'S-1')
    .replace(/\b10 Q\b/g, '10-Q')
    .replace(/\b10 K\b/g, '10-K');
}

function getPublisherName(hostname) {
  const host = hostname.replace(/^www\./i, '').toLowerCase();
  if (DOMAIN_NAMES[host]) return DOMAIN_NAMES[host];
  // Try stripping one subdomain (e.g. news.foo.com -> foo.com)
  const parts = host.split('.');
  if (parts.length > 2) {
    const parent = parts.slice(-2).join('.');
    if (DOMAIN_NAMES[parent]) return DOMAIN_NAMES[parent];
  }
  const core = parts.length >= 2 ? parts[parts.length - 2] : host;
  return core.charAt(0).toUpperCase() + core.slice(1);
}

/**
 * Turns a raw URL into a clean, publication-grade source label
 * (e.g. "Bloomberg — Sanofi's $41 Billion Insmed Deal Shows Cost of a Patent Cliff").
 * If `existingLabel` is already a clean human title (not a URL), returns it unchanged.
 */
export function formatSourceLabel(url, existingLabel = '') {
  const trimmedLabel = String(existingLabel || '').trim();
  if (trimmedLabel && !/^https?:\/\//i.test(trimmedLabel) && !/^www\./i.test(trimmedLabel)) {
    return trimmedLabel;
  }

  const rawUrl = String(url || trimmedLabel || '').trim();
  if (!/^https?:\/\//i.test(rawUrl)) return trimmedLabel || rawUrl;

  try {
    const parsed = new URL(rawUrl);
    const publisher = getPublisherName(parsed.hostname);
    const segments = parsed.pathname.split('/').filter(Boolean);

    // Special handling for SEC EDGAR filings
    if (parsed.hostname.includes('sec.gov')) {
      const last = segments[segments.length - 1] || '';
      if (/defa14a/i.test(last)) return 'SEC EDGAR — Definitive Additional Proxy Materials (DEFA14A)';
      if (/10-?q|20260930|20260630|20260331/i.test(last)) return 'SEC EDGAR — Quarterly Report (Form 10-Q)';
      if (/10-?k/i.test(last)) return 'SEC EDGAR — Annual Report (Form 10-K)';
      if (/s-?1/i.test(last)) return 'SEC EDGAR — Registration Statement (Form S-1)';
      return 'SEC EDGAR — Regulatory Filing';
    }

    // Special handling for Financial Times UUID URLs
    if (parsed.hostname.includes('ft.com') && segments[0] === 'content') {
      return 'Financial Times — Market & Deal Coverage';
    }

    // Special handling for PDFs
    const lastSeg = segments[segments.length - 1] || '';
    if (/\.pdf$/i.test(lastSeg)) {
      const pdfTitle = titleCaseSlug(lastSeg);
      return pdfTitle ? `${publisher} — ${pdfTitle} (PDF)` : `${publisher} — Official Document (PDF)`;
    }

    // Pick the most descriptive path segment from the end
    const genericSegments = new Set([
      'default.aspx', 'index.html', 'index.htm', 'news', 'articles', 'press-releases',
      'press-release', 'details', 'content', 'en', 'it', 'us', 'our-business',
    ]);

    let candidate = '';
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      if (genericSegments.has(seg.toLowerCase())) continue;
      if (/^\d{4}$/.test(seg) || /^\d{1,2}$/.test(seg)) continue;
      if (/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-\d+$/.test(seg)) {
        // e.g. Sanofi press release timestamp: 2026-11-24-06-30-00-3409002
        const m = seg.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) {
          const dt = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
          const fmt = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
          return `${publisher} — Official Press Release (${fmt})`;
        }
        continue;
      }
      const cleaned = titleCaseSlug(seg);
      if (cleaned && cleaned.length >= 4) {
        candidate = cleaned;
        break;
      }
    }

    if (candidate) {
      // Avoid duplicating publisher name if candidate already starts with it
      if (candidate.toLowerCase().startsWith(publisher.toLowerCase())) {
        return candidate;
      }
      return `${publisher} — ${candidate}`;
    }

    if (parsed.pathname.includes('our-business')) {
      return `${publisher} — Business Overview`;
    }

    return `${publisher} — Official Source`;
  } catch {
    return trimmedLabel || rawUrl;
  }
}

/**
 * Extracts a short clean domain label (e.g. "bloomberg.com", "sec.gov") for subtle source badges.
 */
export function getSourceDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

// Abbreviations that end with a period and should NOT trigger a sentence split
const ABBREV_RE = /\b(?:U\.S|U\.K|E\.U|Mr|Mrs|Ms|Dr|Prof|Inc|Ltd|Corp|Co|St|No|vs|etc|al|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Fig|Eq|Sec)\.\s*$/i;

/**
 * Splits overly long unbroken walls of text (> ~580 chars) into crisp, readable
 * 2-4 sentence editorial paragraphs at natural sentence boundaries.
 * Short/normal paragraphs are returned untouched as a 1-element array.
 */
export function splitLongParagraph(text, { triggerLength = 560, targetLength = 400 } = {}) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= triggerLength) return [cleaned];

  // Tokenize into sentences while respecting decimals ($41.0bn, 5.4%) and abbreviations (U.S., Inc.)
  const sentences = [];
  let start = 0;
  for (let i = 0; i < cleaned.length - 1; i++) {
    const ch = cleaned[i];
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;

    // Must be followed by whitespace + uppercase letter / quote / opening paren / digit
    const rest = cleaned.slice(i + 1);
    const nextMatch = rest.match(/^(\s+)(["'“‘(]?[A-Z0-9])/);
    if (!nextMatch) continue;

    // Skip decimal numbers (e.g. "41.0") and common abbreviations
    if (ch === '.' && i > 0 && /\d/.test(cleaned[i - 1]) && /^\d/.test(cleaned[i + 1])) continue;
    const chunkSoFar = cleaned.slice(start, i + 1);
    if (ch === '.' && ABBREV_RE.test(chunkSoFar)) continue;

    sentences.push(chunkSoFar.trim());
    start = i + 1 + nextMatch[1].length;
    i = start - 1;
  }
  const tail = cleaned.slice(start).trim();
  if (tail) sentences.push(tail);

  // Need at least 4 sentences to split cleanly into balanced paragraphs
  if (sentences.length < 4) return [cleaned];

  const paragraphs = [];
  let current = '';

  for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
    const sentence = sentences[sIdx];
    const remaining = sentences.length - sIdx - 1;
    const candidate = current ? `${current} ${sentence}` : sentence;

    // Flush if we hit targetLength and there are at least 2 sentences (or enough chars) left so we never leave a tiny 1-line orphan
    if (current && candidate.length > targetLength && (remaining >= 1 || sentence.length > 160)) {
      if (current.length >= 220) {
        paragraphs.push(current);
        current = sentence;
        continue;
      }
    }
    current = candidate;
  }
  if (current) paragraphs.push(current);

  // If the last chunk is very short (< 180 chars) and we have > 1 paragraph, merge it back smoothly
  if (paragraphs.length > 1 && paragraphs[paragraphs.length - 1].length < 180) {
    const last = paragraphs.pop();
    paragraphs[paragraphs.length - 1] = `${paragraphs[paragraphs.length - 1]} ${last}`;
  }

  return paragraphs;
}
