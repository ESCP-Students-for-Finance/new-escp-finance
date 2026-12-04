import React, { useState, useEffect, useRef, useId } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import Header from '../components/Header';
import Footer from '../components/Footer';
import { ArticleMeta } from '../components/articles/ArticleMeta';
import { ArticleContentRenderer } from '../components/articles/ArticleContentRenderer';
import {
  extractDocumentFile,
  compressImageDataUrl,
  fileToDataUrl,
  parseDraftLocally,
  slugify,
} from '../utils/documentParser';

const SESSION_KEY = 'escp_publisher_token';

const CATEGORIES = [
  'M&A',
  'Healthcare & M&A',
  'Healthcare & Pharma',
  'Tech & Capital Markets',
  'Equities',
  'Geopolitics & Markets',
  'Banking & Workforce',
  'Private Markets & Secondaries',
  'Aerospace & Capital Markets',
  'Crypto & Stablecoins',
  'Macroeconomics',
];

const BLOCK_TYPE_LABELS = {
  lead: 'Lead Deck',
  heading: 'Section Heading',
  paragraph: 'Paragraph',
  table: 'Data Table',
  figure: 'Chart / Figure',
  quote: 'Pull Quote',
  byline: 'Author Byline',
  references: 'References List',
};

const SAMPLE_DRAFT = `Sanofi’s $41 Billion Bet on Insmed to Rebuild Growth Before the Dupixent Patent Cliff
Sanofi Buys Growth Beyond Dupixent
On 24 November 2026, Sanofi agreed to acquire Insmed for $175 per share in cash, valuing the US biopharmaceutical company at approximately $41.0 billion, or EUR37.6 billion. The offer represented a 46% premium to Insmed's unaffected closing price on 18 November, and the deal is expected to close in the first half of 2027 subject to shareholder and regulatory approvals.
Table 1. Deal terms and financing at a glance
| Term | Key figure | Interpretation |
| Offer price | $175 per Insmed share, all cash | The consideration gives Insmed shareholders cash certainty. |
| Equity value | $41.0bn, or EUR37.6bn | Sanofi’s largest transaction in two decades. |
| Premium | 46% to the unaffected 18 Nov close | The reference price predates transaction reports. |
Source: Sanofi and Insmed announcements.
Written by Francesco Kaitsas
References:
https://www.sanofi.com/en/media-room/press-releases/2026/2026-11-24-06-30-00-3409002
https://investor.insmed.com/2026-11-24-Sanofi-to-Acquire-Insmed-in-Strategic-Step-that-Strengthens-Long-Term-Future`;

async function apiCall(payload, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch('/api/publisher', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `Request failed (${resp.status})`);
    err.status = resp.status;
    err.details = data.details;
    throw err;
  }
  return data;
}

export default function PublishArticlePage() {
  const headingRef = useRef(null);
  const passwordInputId = useId();
  const fileInputId = useId();
  const coverUploadId = useId();

  // Auth & server status
  const [token, setToken] = useState(() => sessionStorage.getItem(SESSION_KEY) || '');
  const [demoMode, setDemoMode] = useState(false);
  const [serverStatus, setServerStatus] = useState(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  // Wizard step: 1 = Upload, 2 = Review & Edit, 3 = Published
  const [step, setStep] = useState(1);

  // Step 1: Document ingestion
  const [isDragging, setIsDragging] = useState(false);
  const [uploadedDoc, setUploadedDoc] = useState(null);
  const [pastedText, setPastedText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseStatus, setParseStatus] = useState('');
  const [parseProgress, setParseProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  // Step 2: Structured Article + Cover + Figures
  const [article, setArticle] = useState(null);
  const [parsedByModel, setParsedByModel] = useState('');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [coverPrompt, setCoverPrompt] = useState('');
  const [showPromptEditor, setShowPromptEditor] = useState(false);
  const [generatingCover, setGeneratingCover] = useState(false);
  const [coverProgress, setCoverProgress] = useState(0);
  const [coverNotice, setCoverNotice] = useState('');
  const [coverErrorDetails, setCoverErrorDetails] = useState([]);
  const [figures, setFigures] = useState([]); // [{ figureIndex, filename, alt, dataUrl }]
  const [viewMode, setViewMode] = useState('editor'); // 'editor' | 'preview'
  const [previewColorCard, setPreviewColorCard] = useState(false);
  const [customCategory, setCustomCategory] = useState(false);

  // Step 3: Publish result
  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState(null);
  const [deployCountdown, setDeployCountdown] = useState(0);

  // Countdown timer on Step 3 when publishing directly to live site
  useEffect(() => {
    if (step !== 3 || publishResult?.mode !== 'direct' || deployCountdown <= 0) return;
    const t = setTimeout(() => setDeployCountdown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [step, publishResult, deployCountdown]);

  const isUnlocked = Boolean(token) || demoMode;

  // Check server configuration & existing session on load
  useEffect(() => {
    let cancelled = false;
    apiCall({ action: 'status' }, token || null)
      .then((status) => {
        if (cancelled) return;
        setServerStatus(status);
        if (token && !status.authenticated) {
          sessionStorage.removeItem(SESSION_KEY);
          setToken('');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServerStatus({ hasPassword: false, hasGemini: false, hasGithub: false, offline: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Focus step heading on step transitions (accessible multi-step form pattern)
  useEffect(() => {
    if (isUnlocked && headingRef.current) {
      headingRef.current.focus();
    }
  }, [step, isUnlocked]);

  // --- Handlers: Auth -------------------------------------------------------
  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    if (!password.trim()) {
      setAuthError('Please enter the team passphrase.');
      return;
    }
    setAuthLoading(true);
    try {
      const data = await apiCall({ action: 'login', password });
      sessionStorage.setItem(SESSION_KEY, data.token);
      setToken(data.token);
      setDemoMode(false);
      setPassword('');
    } catch (err) {
      setAuthError(err.message || 'Could not sign in.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setToken('');
    setDemoMode(false);
    setStep(1);
    setErrorMsg('');
  };

  // --- Handlers: Document Upload --------------------------------------------
  const processFile = async (file) => {
    if (!file) return;
    setErrorMsg('');
    const name = file.name.toLowerCase();
    if (!name.endsWith('.docx') && !name.endsWith('.txt') && !name.endsWith('.md')) {
      setErrorMsg('Please upload a Word document (.docx), Markdown (.md), or text (.txt) file.');
      return;
    }
    try {
      const extracted = await extractDocumentFile(file);
      setUploadedDoc(extracted);
      setFigures(extracted.extractedFigures || []);
    } catch (err) {
      setErrorMsg(`Could not read "${file.name}": ${err.message}`);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  // --- Handlers: Fast Hybrid Parse + Auto Cover Generation with Live % ------
  const generateCover = async (art, promptOverride = '') => {
    if (demoMode || !token) {
      setCoverNotice('Connect HF_TOKEN or GEMINI_API_KEY & sign in to generate covers with AI, or upload an image directly below.');
      return false;
    }
    setGeneratingCover(true);
    setCoverProgress(12);
    setCoverNotice('');
    setCoverErrorDetails([]);

    const tick = setInterval(() => {
      setCoverProgress((p) => (p < 92 ? p + Math.max(1, Math.round((92 - p) / 5)) : p));
    }, 350);

    try {
      const res = await apiCall(
        {
          action: 'generate-cover',
          title: art.title,
          excerpt: art.excerpt,
          category: art.category,
          customPrompt: promptOverride || art.coverPrompt || '',
        },
        token
      );
      setCoverProgress(96);
      const compressed = await compressImageDataUrl(res.imageDataUrl, {
        maxWidth: 1440,
        quality: 0.86,
        preferType: 'image/jpeg',
      });
      setCoverImageUrl(compressed);
      if (res.promptUsed) setCoverPrompt(res.promptUsed);
      setCoverProgress(100);
      setCoverNotice(`Generated with ${res.modelUsed}. Hover the card below to test the site's grayscale-to-color effect.`);
      return true;
    } catch (err) {
      setCoverNotice(err.message || 'AI cover generation failed. You can upload a cover image manually below.');
      if (Array.isArray(err.details)) setCoverErrorDetails(err.details);
      return false;
    } finally {
      clearInterval(tick);
      setGeneratingCover(false);
    }
  };

  const handleAnalyzeArticle = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const rawText = uploadedDoc?.rawText || pastedText.trim();
    const rawHtml = uploadedDoc?.rawHtml || '';
    const extractedFigs = uploadedDoc?.extractedFigures || figures || [];

    if (!rawText || rawText.length < 40) {
      setErrorMsg('Please upload a Word document (.docx) or paste the article text first.');
      return;
    }

    setParsing(true);
    setParseProgress(15);
    setParseStatus('15% — Extracting headings, tables, charts & references…');

    // Step A (50ms, 100% lossless): Deterministic local extraction of all blocks from mammoth HTML / text
    const baseArticle = parseDraftLocally(rawText, extractedFigs, rawHtml);
    let finalArticle = baseArticle;
    let modelUsed = 'local-docx-parser';

    // Smooth ticker while waiting for network calls
    let ceiling = 58;
    const ticker = setInterval(() => {
      setParseProgress((p) => (p < ceiling ? p + 2 : p));
    }, 250);

    try {
      // Step B (~1-2s): Fast AI metadata polish (title, lead deck, excerpt, category, slug, cover prompt)
      if (!demoMode && token) {
        setParseProgress(35);
        setParseStatus('Polishing headline, excerpt, category & cover prompt with open-source AI…');
        try {
          const enrichRes = await apiCall(
            {
              action: 'enrich',
              title: baseArticle.title,
              sampleText: rawText.slice(0, 4500),
            },
            token
          );
          const meta = enrichRes.meta || {};
          modelUsed = enrichRes.modelUsed || modelUsed;
          const updatedBlocks = [...baseArticle.blocks];
          if (meta.lead && updatedBlocks[0]?.type === 'lead') {
            updatedBlocks[0] = { ...updatedBlocks[0], text: meta.lead };
          }
          finalArticle = {
            ...baseArticle,
            title: meta.title || baseArticle.title,
            excerpt: meta.excerpt || baseArticle.excerpt,
            category: meta.category || baseArticle.category,
            slug: meta.slug || baseArticle.slug,
            coverPrompt: meta.coverPrompt || baseArticle.coverPrompt,
            blocks: updatedBlocks,
          };
        } catch (aiErr) {
          if (aiErr.status === 401) throw aiErr;
          // Non-fatal: deterministic metadata from baseArticle is already clean and usable
        }
      }

      // Hydrate extracted figure data URLs onto figure blocks for instant live preview
      const figByIdx = new Map(extractedFigs.map((f) => [f.figureIndex, f]));
      const hydratedBlocks = (finalArticle.blocks || []).map((block) => {
        if (block.type === 'figure' && block.figureIndex && figByIdx.has(block.figureIndex)) {
          return { ...block, src: figByIdx.get(block.figureIndex).dataUrl };
        }
        return block;
      });

      finalArticle = { ...finalArticle, blocks: hydratedBlocks };
      setArticle(finalArticle);
      setParsedByModel(modelUsed);
      setCustomCategory(!CATEGORIES.includes(finalArticle.category));
      setCoverPrompt(finalArticle.coverPrompt || '');
      setFigures(extractedFigs);

      // Step C: Generate AI cover image right here with live progress up to 100%
      if (
        !demoMode &&
        token &&
        (serverStatus?.hasCloudflare || serverStatus?.hasHuggingFace || serverStatus?.hasGemini !== false)
      ) {
        ceiling = 94;
        setParseProgress(65);
        setParseStatus('Generating 16:9 editorial cover image with FLUX.1…');
        await generateCover(finalArticle, finalArticle.coverPrompt);
      }

      setParseProgress(100);
      setParseStatus('Done! Opening review & preview…');
      setStep(2);
      setViewMode('editor');
    } catch (err) {
      if (err.status === 401) {
        handleSignOut();
        setAuthError('Your session expired. Please enter the team passphrase again.');
      } else {
        setErrorMsg(err.message || 'Could not parse the article.');
      }
    } finally {
      clearInterval(ticker);
      setParsing(false);
      setParseProgress(0);
      setParseStatus('');
    }
  };

  // --- Handlers: Editing metadata & blocks ----------------------------------
  const updateField = (field, value) => {
    setArticle((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [field]: value };
      return next;
    });
  };

  const updateBlock = (index, updater) => {
    setArticle((prev) => {
      if (!prev) return prev;
      const nextBlocks = [...prev.blocks];
      nextBlocks[index] = typeof updater === 'function' ? updater(nextBlocks[index]) : { ...nextBlocks[index], ...updater };
      return { ...prev, blocks: nextBlocks };
    });
  };

  const moveBlock = (index, dir) => {
    setArticle((prev) => {
      if (!prev) return prev;
      const target = index + dir;
      if (target < 0 || target >= prev.blocks.length) return prev;
      const nextBlocks = [...prev.blocks];
      [nextBlocks[index], nextBlocks[target]] = [nextBlocks[target], nextBlocks[index]];
      return { ...prev, blocks: nextBlocks };
    });
  };

  const removeBlock = (index) => {
    setArticle((prev) => {
      if (!prev) return prev;
      return { ...prev, blocks: prev.blocks.filter((_, idx) => idx !== index) };
    });
  };

  const addBlock = (type) => {
    const templates = {
      heading: { type: 'heading', text: 'New Section Heading' },
      paragraph: { type: 'paragraph', text: '' },
      quote: { type: 'quote', text: '', author: '' },
      table: {
        type: 'table',
        title: 'Table Title',
        header: ['Metric', 'Value', 'Notes'],
        rows: [['Item 1', '—', '—']],
        caption: '',
      },
      figure: {
        type: 'figure',
        src: '',
        alt: 'Chart description',
        caption: 'Figure 1. ',
        source: 'Source: ',
      },
    };
    const newBlock = templates[type];
    if (!newBlock) return;
    setArticle((prev) => {
      if (!prev) return prev;
      // Insert before references/byline if present
      const refIdx = prev.blocks.findIndex((b) => b.type === 'byline' || b.type === 'references');
      const nextBlocks = [...prev.blocks];
      if (refIdx >= 0) {
        nextBlocks.splice(refIdx, 0, newBlock);
      } else {
        nextBlocks.push(newBlock);
      }
      return { ...prev, blocks: nextBlocks };
    });
  };

  const handleCoverUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await fileToDataUrl(file);
      const compressed = await compressImageDataUrl(raw, {
        maxWidth: 1440,
        quality: 0.86,
        preferType: 'image/jpeg',
      });
      setCoverImageUrl(compressed);
      setCoverNotice(`Uploaded "${file.name}" (optimized for fast web loading).`);
    } catch {
      setCoverNotice('Could not read the selected image.');
    }
  };

  const handleFigureUpload = async (blockIdx, file) => {
    if (!file) return;
    try {
      const raw = await fileToDataUrl(file);
      const compressed = await compressImageDataUrl(raw, {
        maxWidth: 1600,
        quality: 0.92,
        preferType: file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      });
      updateBlock(blockIdx, { src: compressed, figureIndex: undefined });
    } catch {
      setErrorMsg('Could not read the uploaded figure image.');
    }
  };

  // --- Handlers: Publish Direct to Website (or PR Draft) --------------------
  const handlePublish = async (mode = 'direct') => {
    setErrorMsg('');
    if (!article) return;

    if (!article.title?.trim() || !article.author?.trim() || !article.excerpt?.trim()) {
      setErrorMsg('Please fill in Title, Author, and Excerpt before publishing.');
      return;
    }
    if (!coverImageUrl) {
      setErrorMsg('Please generate an AI cover image or upload a cover image before publishing.');
      return;
    }
    if (demoMode || !token) {
      setErrorMsg(
        'You are in Local Preview Mode. Sign in with your team passphrase to publish directly, or click "Download JSON" below.'
      );
      return;
    }

    setPublishing(true);
    try {
      const res = await apiCall(
        {
          action: 'publish',
          mode,
          article: {
            ...article,
            slug: slugify(article.slug || article.title),
          },
          coverImageDataUrl: coverImageUrl,
          figures: figures.map((f) => ({
            figureIndex: f.figureIndex,
            filename: f.filename,
            dataUrl: f.dataUrl,
          })),
        },
        token
      );
      setPublishResult(res);
      if (res.mode === 'direct') {
        setDeployCountdown(60);
      }
      setStep(3);
    } catch (err) {
      if (err.status === 401) {
        handleSignOut();
        setAuthError('Your session expired. Please sign in again.');
      } else {
        setErrorMsg(err.message || 'Publishing failed.');
      }
    } finally {
      setPublishing(false);
    }
  };

  const handleDownloadJson = () => {
    if (!article) return;
    const cleanSlug = slugify(article.slug || article.title) || 'article';
    const exportObj = {
      slug: cleanSlug,
      title: article.title,
      excerpt: article.excerpt,
      category: article.category,
      series: article.series,
      author: article.author,
      date: article.date,
      publishedAt: article.publishedAt,
      image: `/articles/${cleanSlug}/cover.jpg`,
      blocks: article.blocks.map((b, idx) => {
        if (b.type === 'figure') {
          const { figureIndex, ...rest } = b;
          return {
            ...rest,
            src: `/articles/${cleanSlug}/figure-${figureIndex || idx + 1}.png`,
          };
        }
        return b;
      }),
    };
    const blob = new Blob([JSON.stringify(exportObj, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cleanSlug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetForNewArticle = () => {
    setUploadedDoc(null);
    setPastedText('');
    setArticle(null);
    setCoverImageUrl('');
    setCoverPrompt('');
    setCoverNotice('');
    setFigures([]);
    setPublishResult(null);
    setErrorMsg('');
    setStep(1);
  };

  // --- Render ---------------------------------------------------------------
  return (
    <div className="min-h-screen flex flex-col bg-[#051C2C] text-white">
      <Helmet>
        <title>Article Publisher | ESCP Students for Finance</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>

      <Header />

      <main className="flex-1 pt-28 pb-20">
        <div className="container mx-auto px-6 md:px-8 max-w-6xl">
          {/* Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-8 mb-8 border-b border-white/10">
            <div>
              <span className="text-xs uppercase tracking-[0.2em] text-[#C5A059] block mb-2">
                Editorial Portal
              </span>
              <h1 className="text-3xl md:text-4xl font-light tracking-tight text-white">
                Article Publisher
              </h1>
              <p className="text-sm text-gray-400 mt-1">
                Upload a Word doc, auto-format tables & charts, generate an AI cover, and submit to the website in one click.
              </p>
            </div>

            {isUnlocked && (
              <div className="flex items-center gap-3">
                {demoMode && (
                  <span className="text-xs px-3 py-1.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    Local Preview Mode
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="text-xs px-4 py-2 rounded-lg border border-white/15 text-gray-300 hover:text-white hover:border-white/40 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>

          {/* ======================== LOCK SCREEN ======================== */}
          {!isUnlocked ? (
            <div className="max-w-md mx-auto mt-6">
              <div className="bg-[#042440] border border-white/10 rounded-2xl p-8 shadow-2xl">
                <h2 className="text-2xl font-light text-white mb-2">Team Sign-In</h2>
                <p className="text-sm text-gray-400 mb-6">
                  Enter the ESCP Finance editorial passphrase to upload and publish articles.
                </p>

                <form onSubmit={handleLogin} method="POST" noValidate>
                  <div className="mb-5">
                    <label
                      htmlFor={passwordInputId}
                      className="block text-sm text-gray-300 mb-2 font-medium"
                    >
                      Team passphrase <span aria-hidden="true" className="text-[#C5A059]">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id={passwordInputId}
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (authError) setAuthError('');
                        }}
                        aria-invalid={authError ? 'true' : undefined}
                        aria-describedby={authError ? 'auth-error-msg' : undefined}
                        placeholder="Enter passphrase"
                        className="w-full min-h-[48px] bg-[#051C2C] border border-white/20 rounded-xl px-4 pr-20 text-base text-white placeholder-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-pressed={showPassword}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-white px-2 py-1 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                      >
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>

                  {authError && (
                    <div
                      id="auth-error-msg"
                      role="alert"
                      className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-300"
                    >
                      {authError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full min-h-[48px] rounded-xl bg-[#C5A059] hover:bg-[#d4b068] disabled:opacity-60 text-[#051C2C] font-semibold text-sm tracking-wide transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    {authLoading ? 'Verifying…' : 'Unlock Publisher'}
                  </button>
                </form>

                {/* Live Environment Checklist */}
                {serverStatus && (
                  <div className="mt-6 pt-6 border-t border-white/10">
                    <p className="text-xs uppercase tracking-wider text-gray-400 mb-3">
                      Portal Status
                    </p>
                    <ul className="space-y-2 text-xs">
                      <StatusRow
                        ok={serverStatus.hasPassword}
                        label="Team passphrase configured"
                        hint="Set PUBLISHER_PASSWORD in Vercel"
                      />
                      <StatusRow
                        ok={serverStatus.hasCloudflare || serverStatus.hasHuggingFace || serverStatus.hasGroq || serverStatus.hasGemini}
                        label={
                          serverStatus.hasCloudflare
                            ? 'Open-source AI parser (Llama 3.3 via Cloudflare)'
                            : serverStatus.hasHuggingFace
                            ? 'Open-source AI parser (Qwen 2.5 / Llama 3.3 via HF)'
                            : serverStatus.hasGroq
                            ? 'Open-source AI parser (Llama 3.3 via Groq)'
                            : 'AI document parser (Gemini)'
                        }
                        hint="Set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN, HF_TOKEN, or GEMINI_API_KEY"
                      />
                      <StatusRow
                        ok={serverStatus.hasCloudflare || serverStatus.hasHuggingFace || serverStatus.hasGemini}
                        label={
                          serverStatus.hasCloudflare
                            ? 'Free AI cover generator (Cloudflare FLUX.1-schnell)'
                            : serverStatus.hasHuggingFace
                            ? 'AI cover generator (Hugging Face FLUX.1)'
                            : 'AI cover generator (Gemini)'
                        }
                        hint="Set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN (free 10k neurons/day)"
                      />
                      <StatusRow
                        ok={serverStatus.hasGithub}
                        label={`GitHub PR publishing (${serverStatus.repo || 'repo'})`}
                        hint="Set GITHUB_TOKEN in Vercel"
                      />
                    </ul>

                    {!serverStatus.hasPassword && (
                      <button
                        type="button"
                        onClick={() => setDemoMode(true)}
                        className="mt-5 w-full min-h-[44px] rounded-xl border border-[#C5A059]/40 bg-[#C5A059]/10 hover:bg-[#C5A059]/20 text-[#C5A059] text-xs font-medium transition-colors"
                      >
                        Open in Local Preview Mode (test without keys)
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* ======================== STEP TRACKER ======================== */}
              <nav aria-label="Publishing progress" className="mb-10">
                <ol className="grid grid-cols-3 gap-3 md:gap-6">
                  {[
                    { num: 1, title: 'Upload Document' },
                    { num: 2, title: 'Review, Cover & Preview' },
                    { num: 3, title: 'Published Live' },
                  ].map((s) => {
                    const isActive = step === s.num;
                    const isDone = step > s.num;
                    const canJump = s.num === 1 || (s.num === 2 && Boolean(article));
                    return (
                      <li
                        key={s.num}
                        aria-current={isActive ? 'step' : undefined}
                        className={`rounded-xl border px-4 py-3 transition-colors ${
                          isActive
                            ? 'bg-[#042440] border-[#C5A059] text-white'
                            : isDone
                            ? 'bg-[#042440]/60 border-emerald-500/40 text-emerald-300'
                            : 'bg-[#042440]/30 border-white/10 text-gray-500'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={!canJump || step === 3}
                          onClick={() => canJump && step !== 3 && setStep(s.num)}
                          className="w-full text-left flex items-center gap-3 disabled:cursor-default"
                        >
                          <span
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${
                              isActive
                                ? 'bg-[#C5A059] text-[#051C2C]'
                                : isDone
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : 'bg-white/5 text-gray-500 border border-white/10'
                            }`}
                          >
                            {isDone ? '✓' : s.num}
                          </span>
                          <span className="text-sm font-medium truncate">{s.title}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </nav>

              {/* Global error banner */}
              {errorMsg && (
                <div
                  role="alert"
                  className="mb-6 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-200 flex items-start justify-between gap-4"
                >
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => setErrorMsg('')}
                    className="text-xs text-red-300 hover:text-white shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* ======================== STEP 1: UPLOAD ======================== */}
              {step === 1 && (
                <form onSubmit={handleAnalyzeArticle} className="max-w-3xl mx-auto">
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    className="text-2xl font-light text-white mb-2 scroll-mt-36 focus:outline-none"
                  >
                    1. Drop the Article Document
                  </h2>
                  <p className="text-sm text-gray-400 mb-6">
                    Upload the Word file (<code className="text-gray-200">.docx</code>) from the articles team. Headings, tables, embedded charts, authors, and references are extracted automatically.
                  </p>

                  {/* Dropzone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    className={`rounded-2xl border-2 border-dashed p-10 text-center transition-colors ${
                      isDragging
                        ? 'border-[#C5A059] bg-[#C5A059]/10'
                        : uploadedDoc
                        ? 'border-emerald-500/50 bg-[#042440]'
                        : 'border-white/20 bg-[#042440]/60 hover:border-white/35'
                    }`}
                  >
                    <input
                      id={fileInputId}
                      type="file"
                      accept=".docx,.md,.txt"
                      onChange={(e) => processFile(e.target.files?.[0])}
                      className="sr-only"
                    />

                    {!uploadedDoc ? (
                      <>
                        <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[#C5A059]/15 border border-[#C5A059]/30 flex items-center justify-center text-[#C5A059] text-2xl">
                          📄
                        </div>
                        <p className="text-lg font-light text-white mb-2">
                          Drag & drop your Word document here
                        </p>
                        <p className="text-xs text-gray-400 mb-6">
                          Supports .docx (including embedded charts & tables), .md, and .txt
                        </p>
                        <label
                          htmlFor={fileInputId}
                          className="inline-flex items-center justify-center min-h-[46px] px-6 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-sm font-medium text-white cursor-pointer transition-colors"
                        >
                          Choose File from Computer
                        </label>
                      </>
                    ) : (
                      <div className="text-left">
                        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                          <div>
                            <span className="text-xs uppercase tracking-wider text-emerald-400 font-medium">
                              Document Ready
                            </span>
                            <h3 className="text-lg font-medium text-white mt-0.5">
                              {uploadedDoc.fileName}
                            </h3>
                          </div>
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor={fileInputId}
                              className="text-xs px-3 py-2 rounded-lg border border-white/20 text-gray-300 hover:text-white cursor-pointer"
                            >
                              Replace file
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setUploadedDoc(null);
                                setFigures([]);
                              }}
                              className="text-xs px-3 py-2 rounded-lg border border-white/10 text-gray-400 hover:text-red-300"
                            >
                              Remove
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3 mb-4">
                          <StatChip label="Words" value={uploadedDoc.stats.wordCount.toLocaleString()} />
                          <StatChip label="Tables Found" value={uploadedDoc.stats.tableCount} />
                          <StatChip label="Charts Extracted" value={uploadedDoc.stats.figureCount} />
                        </div>

                        {uploadedDoc.extractedFigures.length > 0 && (
                          <div className="mt-4 pt-4 border-t border-white/10">
                            <p className="text-xs text-gray-400 mb-3">
                              Automatically extracted charts from your Word doc:
                            </p>
                            <div className="flex flex-wrap gap-3">
                              {uploadedDoc.extractedFigures.map((fig) => (
                                <div
                                  key={fig.figureIndex}
                                  className="bg-white rounded-lg p-2 w-40 shadow"
                                >
                                  <img
                                    src={fig.dataUrl}
                                    alt={fig.alt}
                                    className="w-full h-20 object-contain"
                                  />
                                  <span className="block text-[11px] text-gray-700 mt-1 truncate">
                                    Figure {fig.figureIndex}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Alternative: Paste text or load sample */}
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setShowPasteBox((v) => !v)}
                      aria-expanded={showPasteBox}
                      className="text-xs text-gray-400 hover:text-white underline underline-offset-4"
                    >
                      {showPasteBox ? 'Hide pasted text box' : 'Or paste article text / Google Doc copy directly'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setUploadedDoc(null);
                        setShowPasteBox(true);
                        setPastedText(SAMPLE_DRAFT);
                      }}
                      className="text-xs text-[#C5A059] hover:underline"
                    >
                      Load sample article to test
                    </button>
                  </div>

                  {showPasteBox && (
                    <div className="mt-4">
                      <label htmlFor="pasted-article-text" className="block text-sm text-gray-300 mb-2">
                        Paste full article text
                      </label>
                      <textarea
                        id="pasted-article-text"
                        rows={10}
                        value={pastedText}
                        onChange={(e) => setPastedText(e.target.value)}
                        placeholder="Paste the full article including title, sections, tables, author byline, and references..."
                        className="w-full bg-[#042440] border border-white/15 rounded-xl p-4 text-sm text-gray-200 placeholder-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                      />
                    </div>
                  )}

                  {/* Live Progress Bar & Submit Step 1 */}
                  {parsing && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="mt-6 bg-[#042440] border border-[#C5A059]/30 rounded-xl p-4"
                    >
                      <div className="flex items-center justify-between text-xs mb-2">
                        <span className="text-gray-200 font-medium">{parseStatus}</span>
                        <span className="text-[#C5A059] font-semibold font-mono">{parseProgress}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#051C2C] overflow-hidden">
                        <div
                          className="h-full bg-[#C5A059] transition-all duration-300 ease-out"
                          style={{ width: `${parseProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="mt-8 flex items-center justify-end gap-4">
                    <button
                      type="submit"
                      disabled={parsing}
                      className="min-h-[50px] px-8 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] disabled:opacity-60 text-[#051C2C] font-semibold text-sm tracking-wide transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      {parsing ? `Processing (${parseProgress}%)…` : 'Parse Article & Generate Cover →'}
                    </button>
                  </div>
                </form>
              )}

              {/* ======================== STEP 2: REVIEW & PREVIEW ======================== */}
              {step === 2 && article && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                    <div>
                      <h2
                        ref={headingRef}
                        tabIndex={-1}
                        className="text-2xl font-light text-white scroll-mt-36 focus:outline-none"
                      >
                        2. Review, AI Cover & Live Preview
                      </h2>
                      <p className="text-sm text-gray-400">
                        Check the metadata, customize the AI cover image, and preview how the article will look on the live website.
                        {parsedByModel && (
                          <span className="ml-2 inline-block text-[11px] px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[#C5A059] font-mono">
                            Parsed by {parsedByModel}
                          </span>
                        )}
                      </p>
                    </div>

                    {/* View toggle */}
                    <div
                      role="tablist"
                      aria-label="Workspace view"
                      className="inline-flex rounded-xl bg-[#042440] border border-white/10 p-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === 'editor'}
                        onClick={() => setViewMode('editor')}
                        className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors ${
                          viewMode === 'editor'
                            ? 'bg-[#C5A059] text-[#051C2C]'
                            : 'text-gray-300 hover:text-white'
                        }`}
                      >
                        Edit Details & Sections
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === 'preview'}
                        onClick={() => setViewMode('preview')}
                        className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors ${
                          viewMode === 'preview'
                            ? 'bg-[#C5A059] text-[#051C2C]'
                            : 'text-gray-300 hover:text-white'
                        }`}
                      >
                        Full Website Preview
                      </button>
                    </div>
                  </div>

                  {viewMode === 'editor' ? (
                    <div className="grid lg:grid-cols-12 gap-8">
                      {/* Left Column: Metadata + Cover Image Studio */}
                      <div className="lg:col-span-5 space-y-6">
                        {/* Cover Image Studio */}
                        <section className="bg-[#042440] border border-white/10 rounded-2xl p-6">
                          <div className="flex items-center justify-between mb-4">
                            <h3 className="text-base font-medium text-white">Article Cover Image</h3>
                            <button
                              type="button"
                              onClick={() => setPreviewColorCard((v) => !v)}
                              className="text-xs text-gray-400 hover:text-white"
                            >
                              {previewColorCard ? 'Show grayscale' : 'Show hover color'}
                            </button>
                          </div>

                          {/* Card Preview matching ArticlesPage.jsx */}
                          <div className="aspect-video mb-4 overflow-hidden rounded-xl bg-[#051C2C] border border-white/10 relative flex items-center justify-center">
                            {generatingCover ? (
                              <div className="text-center p-6 w-full max-w-xs">
                                <div className="flex items-center justify-between text-xs mb-2">
                                  <span className="text-gray-300">Generating AI cover…</span>
                                  <span className="text-[#C5A059] font-mono font-semibold">{coverProgress}%</span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                                  <div
                                    className="h-full bg-[#C5A059] transition-all duration-300"
                                    style={{ width: `${coverProgress}%` }}
                                  />
                                </div>
                              </div>
                            ) : coverImageUrl ? (
                              <img
                                src={coverImageUrl}
                                alt={article.title}
                                className={`w-full h-full object-cover transition-all duration-500 ${
                                  previewColorCard ? 'grayscale-0' : 'grayscale hover:grayscale-0'
                                }`}
                              />
                            ) : (
                              <div className="text-center p-6 text-gray-400 text-xs">
                                No cover image yet — generate one with AI or upload your own.
                              </div>
                            )}
                          </div>

                          {coverNotice && (
                            <div role="status" className="text-xs text-gray-400 mb-4 leading-relaxed">
                              <p>{coverNotice}</p>
                              {coverErrorDetails.length > 0 && (
                                <div className="mt-2 p-2.5 rounded-lg bg-[#051C2C] border border-white/10 font-mono text-[11px] text-amber-300/90 space-y-1 break-all">
                                  {coverErrorDetails.map((d, i) => (
                                    <div key={i}>• {d}</div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={generatingCover}
                              onClick={() => generateCover(article, coverPrompt)}
                              className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] disabled:opacity-50 text-[#051C2C] text-xs font-semibold transition-colors"
                            >
                              {generatingCover
                                ? 'Generating…'
                                : coverImageUrl
                                ? 'Regenerate AI Cover'
                                : 'Generate AI Cover'}
                            </button>

                            <label
                              htmlFor={coverUploadId}
                              className="inline-flex items-center justify-center min-h-[42px] px-4 rounded-xl border border-white/20 hover:border-white/40 text-xs font-medium text-gray-200 cursor-pointer transition-colors"
                            >
                              Upload Image
                            </label>
                            <input
                              id={coverUploadId}
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/avif"
                              onChange={handleCoverUpload}
                              className="sr-only"
                            />
                          </div>

                          <div className="mt-3">
                            <button
                              type="button"
                              onClick={() => setShowPromptEditor((v) => !v)}
                              aria-expanded={showPromptEditor}
                              className="text-xs text-gray-400 hover:text-[#C5A059]"
                            >
                              {showPromptEditor ? 'Hide AI image prompt' : 'Customize AI image prompt'}
                            </button>
                            {showPromptEditor && (
                              <div className="mt-2">
                                <label htmlFor="cover-prompt-input" className="sr-only">
                                  AI Cover Prompt
                                </label>
                                <textarea
                                  id="cover-prompt-input"
                                  rows={3}
                                  value={coverPrompt}
                                  onChange={(e) => setCoverPrompt(e.target.value)}
                                  className="w-full bg-[#051C2C] border border-white/15 rounded-xl p-3 text-xs text-gray-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                                />
                              </div>
                            )}
                          </div>
                        </section>

                        {/* Metadata Form */}
                        <section className="bg-[#042440] border border-white/10 rounded-2xl p-6 space-y-4">
                          <h3 className="text-base font-medium text-white">Article Card & Metadata</h3>

                          <Field label="Title" id="art-title" required>
                            <input
                              id="art-title"
                              type="text"
                              value={article.title || ''}
                              onChange={(e) => updateField('title', e.target.value)}
                              className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3.5 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                            />
                          </Field>

                          <Field
                            label="Excerpt (for card & LinkedIn preview)"
                            id="art-excerpt"
                            hint={`${(article.excerpt || '').length} chars (ideal: 130–230)`}
                            required
                          >
                            <textarea
                              id="art-excerpt"
                              rows={3}
                              value={article.excerpt || ''}
                              onChange={(e) => updateField('excerpt', e.target.value)}
                              className="w-full bg-[#051C2C] border border-white/15 rounded-xl p-3 text-sm text-gray-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                            />
                          </Field>

                          <div className="grid grid-cols-2 gap-3">
                            <Field label="Category" id="art-category">
                              {!customCategory ? (
                                <select
                                  id="art-category"
                                  value={CATEGORIES.includes(article.category) ? article.category : '__custom__'}
                                  onChange={(e) => {
                                    if (e.target.value === '__custom__') {
                                      setCustomCategory(true);
                                    } else {
                                      updateField('category', e.target.value);
                                    }
                                  }}
                                  className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                                >
                                  {CATEGORIES.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                  <option value="__custom__">Custom category…</option>
                                </select>
                              ) : (
                                <div className="flex gap-1">
                                  <input
                                    id="art-category"
                                    type="text"
                                    value={article.category || ''}
                                    onChange={(e) => updateField('category', e.target.value)}
                                    className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3 text-sm text-white"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setCustomCategory(false)}
                                    className="px-2 text-xs text-gray-400 hover:text-white"
                                    title="Use preset list"
                                  >
                                    ×
                                  </button>
                                </div>
                              )}
                            </Field>

                            <Field label="Series" id="art-series">
                              <input
                                id="art-series"
                                type="text"
                                value={article.series || ''}
                                onChange={(e) => updateField('series', e.target.value)}
                                placeholder="Market Momentum | Week 49"
                                className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3 text-sm text-white"
                              />
                            </Field>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <Field label="Author(s)" id="art-author" required>
                              <input
                                id="art-author"
                                type="text"
                                value={article.author || ''}
                                onChange={(e) => updateField('author', e.target.value)}
                                className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3 text-sm text-white"
                              />
                            </Field>

                            <Field label="Publish Date" id="art-date">
                              <input
                                id="art-date"
                                type="text"
                                value={article.date || ''}
                                onChange={(e) => updateField('date', e.target.value)}
                                placeholder="Dec 4, 2026"
                                className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3 text-sm text-white"
                              />
                            </Field>
                          </div>

                          <Field
                            label="URL Slug"
                            id="art-slug"
                            hint={`/articles/${slugify(article.slug || article.title)}`}
                          >
                            <input
                              id="art-slug"
                              type="text"
                              autoCorrect="off"
                              autoCapitalize="none"
                              spellCheck={false}
                              value={article.slug || ''}
                              onChange={(e) => updateField('slug', e.target.value)}
                              className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3 text-sm font-mono text-gray-200"
                            />
                          </Field>
                        </section>
                      </div>

                      {/* Right Column: Structured Blocks Editor */}
                      <div className="lg:col-span-7 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-base font-medium text-white">
                            Article Sections ({article.blocks.length} blocks)
                          </h3>
                          <div className="flex flex-wrap gap-1.5">
                            {['heading', 'paragraph', 'table', 'figure', 'quote'].map((type) => (
                              <button
                                key={type}
                                type="button"
                                onClick={() => addBlock(type)}
                                className="text-xs px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 transition-colors"
                              >
                                + {BLOCK_TYPE_LABELS[type]}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-3">
                          {article.blocks.map((block, idx) => (
                            <BlockEditorCard
                              key={idx}
                              block={block}
                              index={idx}
                              total={article.blocks.length}
                              onChange={(patch) => updateBlock(idx, patch)}
                              onMove={(dir) => moveBlock(idx, dir)}
                              onRemove={() => removeBlock(idx)}
                              onUploadFigure={(file) => handleFigureUpload(idx, file)}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* ======================== FULL WEBSITE PREVIEW ======================== */
                    <div className="space-y-8">
                      {/* Card Preview */}
                      <div className="bg-[#042440]/60 border border-white/10 rounded-2xl p-6">
                        <span className="text-xs uppercase tracking-wider text-[#C5A059] block mb-4">
                          How it looks on the Articles Grid
                        </span>
                        <div className="max-w-sm">
                          <div className="aspect-video mb-4 overflow-hidden bg-[#042440]">
                            {coverImageUrl ? (
                              <img
                                src={coverImageUrl}
                                alt={article.title}
                                className="w-full h-full object-cover filter grayscale hover:grayscale-0 transition-all duration-700"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-xs text-gray-500">
                                Cover image pending
                              </div>
                            )}
                          </div>
                          <div className="mb-2">
                            <span className="text-xs uppercase tracking-wider text-gray-500">
                              {article.category}
                            </span>
                          </div>
                          {article.series && (
                            <div className="mb-1.5">
                              <span className="text-sm font-light text-gray-400">{article.series}</span>
                            </div>
                          )}
                          <h3 className="text-xl font-medium text-white mb-2">{article.title}</h3>
                          <p className="text-sm text-gray-400 leading-relaxed mb-3">{article.excerpt}</p>
                          <div className="flex items-center justify-between text-xs text-gray-500">
                            <span>{article.author}</span>
                            <span>{article.date}</span>
                          </div>
                        </div>
                      </div>

                      {/* Exact Article Page Render */}
                      <div className="bg-[#051C2C] border border-white/15 rounded-2xl p-8 md:p-12 shadow-2xl">
                        <span className="text-xs uppercase tracking-wider text-[#C5A059] block mb-6">
                          Exact Live Article Page Preview
                        </span>
                        <div className="max-w-4xl mx-auto">
                          <header className="mb-12">
                            <ArticleMeta
                              category={article.category}
                              title={article.title}
                              author={article.author}
                              date={article.date}
                              series={article.series}
                            />
                          </header>
                          <div className="prose prose-invert max-w-none">
                            <ArticleContentRenderer blocks={article.blocks} />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Sticky Action Bar */}
                  <div className="mt-10 pt-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="min-h-[46px] px-5 rounded-xl border border-white/15 text-sm text-gray-300 hover:text-white transition-colors"
                    >
                      ← Back to Upload
                    </button>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={handleDownloadJson}
                        className="min-h-[46px] px-5 rounded-xl border border-white/20 text-sm text-gray-200 hover:border-white/40 transition-colors"
                      >
                        Download JSON
                      </button>

                      <button
                        type="button"
                        onClick={() => setViewMode(viewMode === 'preview' ? 'editor' : 'preview')}
                        className="min-h-[46px] px-5 rounded-xl border border-[#C5A059]/40 text-sm text-[#C5A059] hover:bg-[#C5A059]/10 transition-colors"
                      >
                        {viewMode === 'preview' ? 'Back to Editor' : 'Preview Live Page'}
                      </button>

                      <button
                        type="button"
                        disabled={publishing}
                        onClick={() => handlePublish('pr')}
                        className="min-h-[46px] px-4 rounded-xl border border-white/15 text-xs text-gray-300 hover:text-white hover:border-white/35 disabled:opacity-50 transition-colors"
                      >
                        Save as PR Draft
                      </button>

                      <button
                        type="button"
                        disabled={publishing}
                        onClick={() => handlePublish('direct')}
                        className="min-h-[48px] px-7 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] disabled:opacity-60 text-[#051C2C] font-semibold text-sm tracking-wide transition-colors"
                      >
                        {publishing ? 'Publishing to Website…' : 'Publish Live to Website →'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ======================== STEP 3: SUCCESS ======================== */}
              {step === 3 && publishResult && (
                <div className="max-w-2xl mx-auto bg-[#042440] border border-emerald-500/30 rounded-2xl p-8 md:p-10 text-center">
                  <div className="w-16 h-16 mx-auto mb-5 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-3xl text-emerald-400">
                    ✓
                  </div>
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    className="text-3xl font-light text-white mb-3 focus:outline-none"
                  >
                    {publishResult.mode === 'direct' ? 'Article Published!' : 'Pull Request Opened!'}
                  </h2>

                  {publishResult.mode === 'direct' ? (
                    <p className="text-gray-300 text-sm leading-relaxed mb-6">
                      Your article, AI cover image, and charts were pushed directly to{' '}
                      <code className="text-[#C5A059]">{publishResult.branch}</code>.{' '}
                      {deployCountdown > 0 ? (
                        <>
                          Vercel is building the live site now — ready in roughly{' '}
                          <strong className="text-white">{deployCountdown}s</strong>.
                        </>
                      ) : (
                        <strong className="text-emerald-300">
                          Deploy should be live now! Open your article below.
                        </strong>
                      )}
                    </p>
                  ) : (
                    <p className="text-gray-300 text-sm leading-relaxed mb-6">
                      Your article, cover image, and charts have been committed to branch{' '}
                      <code className="text-[#C5A059]">{publishResult.branch}</code>. Vercel is building a live preview link on the PR right now (~1 minute). Review it and click <strong>Merge pull request</strong> to publish live!
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-center gap-3 mb-8">
                    {publishResult.mode === 'direct' ? (
                      <>
                        <a
                          href={`/articles/${publishResult.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center min-h-[48px] px-7 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#051C2C] font-semibold text-sm transition-colors"
                        >
                          Open Live Article →
                        </a>
                        {publishResult.commitUrl && (
                          <a
                            href={publishResult.commitUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center min-h-[48px] px-5 rounded-xl border border-white/20 text-sm text-gray-200 hover:text-white transition-colors"
                          >
                            View Commit
                          </a>
                        )}
                      </>
                    ) : (
                      <a
                        href={publishResult.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center min-h-[48px] px-7 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#051C2C] font-semibold text-sm transition-colors"
                      >
                        Open Pull Request #{publishResult.prNumber} on GitHub →
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={resetForNewArticle}
                      className="min-h-[48px] px-6 rounded-xl border border-white/20 text-sm text-gray-200 hover:text-white transition-colors"
                    >
                      Publish Another Article
                    </button>
                  </div>

                  <div className="text-left bg-[#051C2C] border border-white/10 rounded-xl p-5">
                    <p className="text-xs uppercase tracking-wider text-gray-400 mb-3">
                      Files Committed ({publishResult.filesCommitted?.length || 0})
                    </p>
                    <ul className="space-y-1.5 text-xs font-mono text-gray-300">
                      {(publishResult.filesCommitted || []).map((f) => (
                        <li key={f}>• {f}</li>
                      ))}
                    </ul>
                    <p className="text-xs text-gray-400 mt-4 pt-3 border-t border-white/10">
                      Article URL:{' '}
                      <Link to={`/articles/${publishResult.slug}`} className="text-[#C5A059] hover:underline">
                        /articles/{publishResult.slug}
                      </Link>
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}

// --- Subcomponents ----------------------------------------------------------

function StatusRow({ ok, label, hint }) {
  return (
    <li className="flex items-start gap-2.5">
      <span
        aria-hidden="true"
        className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${ok ? 'bg-emerald-400' : 'bg-amber-400'}`}
      />
      <div>
        <span className={ok ? 'text-gray-200' : 'text-amber-200'}>{label}</span>
        {!ok && <span className="block text-[11px] text-gray-400">{hint}</span>}
      </div>
    </li>
  );
}

function StatChip({ label, value }) {
  return (
    <div className="bg-[#051C2C] border border-white/10 rounded-xl px-4 py-3">
      <span className="block text-xl font-light text-white">{value}</span>
      <span className="text-[11px] uppercase tracking-wider text-gray-400">{label}</span>
    </div>
  );
}

function Field({ label, id, hint, required, children }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <label htmlFor={id} className="text-xs font-medium text-gray-300">
          {label} {required && <span aria-hidden="true" className="text-[#C5A059]">*</span>}
        </label>
        {hint && <span className="text-[11px] text-gray-500">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function BlockEditorCard({ block, index, total, onChange, onMove, onRemove, onUploadFigure }) {
  const fileId = useId();
  const label = BLOCK_TYPE_LABELS[block.type] || block.type;

  return (
    <div className="bg-[#042440] border border-white/10 rounded-xl p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <span className="text-[11px] uppercase tracking-wider px-2.5 py-1 rounded-md bg-white/5 text-[#C5A059] font-medium">
          {label}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            aria-label="Move section up"
            className="px-2 py-1 text-xs rounded hover:bg-white/10 text-gray-400 hover:text-white disabled:opacity-30"
          >
            ↑
          </button>
          <button
            type="button"
            disabled={index === total - 1}
            onClick={() => onMove(1)}
            aria-label="Move section down"
            className="px-2 py-1 text-xs rounded hover:bg-white/10 text-gray-400 hover:text-white disabled:opacity-30"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label="Delete section"
            className="px-2 py-1 text-xs rounded hover:bg-red-500/20 text-gray-400 hover:text-red-300"
          >
            Delete
          </button>
        </div>
      </div>

      {(block.type === 'lead' || block.type === 'heading' || block.type === 'byline') && (
        <input
          type="text"
          aria-label={label}
          value={block.text || ''}
          onChange={(e) => onChange({ text: e.target.value })}
          className="w-full min-h-[42px] bg-[#051C2C] border border-white/15 rounded-lg px-3 text-sm text-white"
        />
      )}

      {block.type === 'paragraph' && (
        <textarea
          rows={4}
          aria-label="Paragraph text"
          value={block.text || ''}
          onChange={(e) => onChange({ text: e.target.value })}
          className="w-full bg-[#051C2C] border border-white/15 rounded-lg p-3 text-sm text-gray-200 leading-relaxed"
        />
      )}

      {block.type === 'quote' && (
        <div className="space-y-2">
          <textarea
            rows={2}
            aria-label="Quote text"
            placeholder="Quote text..."
            value={block.text || ''}
            onChange={(e) => onChange({ text: e.target.value })}
            className="w-full bg-[#051C2C] border border-white/15 rounded-lg p-3 text-sm text-gray-200"
          />
          <input
            type="text"
            aria-label="Quote attribution"
            placeholder="Attribution (optional)"
            value={block.author || ''}
            onChange={(e) => onChange({ author: e.target.value })}
            className="w-full min-h-[38px] bg-[#051C2C] border border-white/15 rounded-lg px-3 text-xs text-gray-300"
          />
        </div>
      )}

      {block.type === 'table' && (
        <div className="space-y-3">
          <input
            type="text"
            aria-label="Table title"
            placeholder="Table title"
            value={block.title || ''}
            onChange={(e) => onChange({ title: e.target.value })}
            className="w-full min-h-[40px] bg-[#051C2C] border border-white/15 rounded-lg px-3 text-sm font-medium text-white"
          />
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  {(block.header || []).map((col, cIdx) => (
                    <th key={cIdx} className="p-1">
                      <input
                        type="text"
                        aria-label={`Column ${cIdx + 1} header`}
                        value={col}
                        onChange={(e) => {
                          const header = [...(block.header || [])];
                          header[cIdx] = e.target.value;
                          onChange({ header });
                        }}
                        className="w-full bg-[#051C2C] border border-white/20 rounded px-2 py-1.5 text-gray-200 font-semibold"
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(block.rows || []).map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="p-1">
                        <input
                          type="text"
                          aria-label={`Row ${rIdx + 1} column ${cIdx + 1}`}
                          value={cell}
                          onChange={(e) => {
                            const rows = block.rows.map((r) => [...r]);
                            rows[rIdx][cIdx] = e.target.value;
                            onChange({ rows });
                          }}
                          className="w-full bg-[#051C2C] border border-white/10 rounded px-2 py-1.5 text-gray-300"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                const cols = (block.header || []).length || 3;
                onChange({ rows: [...(block.rows || []), Array(cols).fill('')] });
              }}
              className="text-xs text-[#C5A059] hover:underline"
            >
              + Add row
            </button>
            <input
              type="text"
              aria-label="Table source caption"
              placeholder="Source caption (optional)"
              value={block.caption || ''}
              onChange={(e) => onChange({ caption: e.target.value })}
              className="flex-1 max-w-md bg-[#051C2C] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-gray-400"
            />
          </div>
        </div>
      )}

      {block.type === 'figure' && (
        <div className="space-y-3">
          {block.src ? (
            <div className="bg-white rounded-xl p-3">
              <img src={block.src} alt={block.alt || ''} className="w-full max-h-64 object-contain" />
            </div>
          ) : (
            <div className="bg-[#051C2C] border border-dashed border-white/20 rounded-xl p-6 text-center text-xs text-gray-400">
              No chart image attached yet
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <label
              htmlFor={fileId}
              className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white cursor-pointer"
            >
              {block.src ? 'Replace Chart Image' : 'Upload Chart Image'}
            </label>
            <input
              id={fileId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => onUploadFigure(e.target.files?.[0])}
              className="sr-only"
            />
          </div>

          <input
            type="text"
            aria-label="Figure caption"
            placeholder="Figure 1. Caption..."
            value={block.caption || ''}
            onChange={(e) => onChange({ caption: e.target.value })}
            className="w-full min-h-[38px] bg-[#051C2C] border border-white/15 rounded-lg px-3 text-xs text-gray-200"
          />
          <input
            type="text"
            aria-label="Figure source"
            placeholder="Source: ..."
            value={block.source || ''}
            onChange={(e) => onChange({ source: e.target.value })}
            className="w-full min-h-[38px] bg-[#051C2C] border border-white/10 rounded-lg px-3 text-xs text-gray-400"
          />
        </div>
      )}

      {block.type === 'references' && (
        <div className="space-y-2">
          <p className="text-xs text-gray-400">
            One reference URL per line ({(block.items || []).length} links):
          </p>
          <textarea
            rows={Math.min(Math.max((block.items || []).length, 3), 10)}
            aria-label="Reference URLs"
            value={(block.items || [])
              .map((item) => (typeof item === 'string' ? item : item.url || item.label || ''))
              .join('\n')}
            onChange={(e) => {
              const items = e.target.value
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean)
                .map((url) => ({ url, label: url }));
              onChange({ items });
            }}
            className="w-full bg-[#051C2C] border border-white/15 rounded-lg p-3 text-xs font-mono text-gray-300"
          />
        </div>
      )}
    </div>
  );
}
