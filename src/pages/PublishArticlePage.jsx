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
import { formatSourceLabel } from '../utils/articleFormatting';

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
  lead: 'Opening Summary',
  heading: 'Section Heading',
  paragraph: 'Paragraph',
  table: 'Table',
  figure: 'Chart / Image',
  quote: 'Quote',
  byline: 'Author Credit',
  references: 'Sources',
};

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
    const err = new Error(data.error || 'Something went wrong. Please try again.');
    err.status = resp.status;
    throw err;
  }
  return data;
}

export default function PublishArticlePage() {
  const headingRef = useRef(null);
  const passwordInputId = useId();
  const fileInputId = useId();
  const coverUploadPreviewId = useId();
  const coverUploadEditId = useId();

  // Auth state
  const [token, setToken] = useState(() => sessionStorage.getItem(SESSION_KEY) || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  // Wizard step: 1 = Upload, 2 = Preview & Edit, 3 = Published
  const [step, setStep] = useState(1);

  // Step 1: Document upload
  const [isDragging, setIsDragging] = useState(false);
  const [uploadedDoc, setUploadedDoc] = useState(null);
  const [pastedText, setPastedText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseStatus, setParseStatus] = useState('');
  const [parseProgress, setParseProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  // Step 2: Structured Article + Cover + Figures (PREVIEW-FIRST by default!)
  const [article, setArticle] = useState(null);
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [coverPrompt, setCoverPrompt] = useState('');
  const [showPromptEditor, setShowPromptEditor] = useState(false);
  const [generatingCover, setGeneratingCover] = useState(false);
  const [coverProgress, setCoverProgress] = useState(0);
  const [coverNotice, setCoverNotice] = useState('');
  const [figures, setFigures] = useState([]);
  const [viewMode, setViewMode] = useState('preview'); // 'preview' (default) | 'editor'
  const [customCategory, setCustomCategory] = useState(false);

  // Step 3: Published confirmation
  const [publishing, setPublishing] = useState(false);
  const [publishedMeta, setPublishedMeta] = useState(null);

  const isUnlocked = Boolean(token);

  // Verify existing session silently on load
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    apiCall({ action: 'status' }, token)
      .then((status) => {
        if (!cancelled && !status.authenticated) {
          sessionStorage.removeItem(SESSION_KEY);
          setToken('');
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Move focus to step heading when moving between steps
  useEffect(() => {
    if (isUnlocked && headingRef.current) {
      headingRef.current.focus();
    }
  }, [step, isUnlocked]);

  // --- Auth handlers --------------------------------------------------------
  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    if (!password.trim()) {
      setAuthError('Please enter the team password.');
      return;
    }
    setAuthLoading(true);
    try {
      const data = await apiCall({ action: 'login', password });
      sessionStorage.setItem(SESSION_KEY, data.token);
      setToken(data.token);
      setPassword('');
    } catch {
      setAuthError('Incorrect password. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setToken('');
    setStep(1);
    setErrorMsg('');
  };

  // --- Upload handlers ------------------------------------------------------
  const processFile = async (file) => {
    if (!file) return;
    setErrorMsg('');
    const name = file.name.toLowerCase();
    if (!name.endsWith('.docx') && !name.endsWith('.txt') && !name.endsWith('.md')) {
      setErrorMsg('Please upload a Word document (.docx) or text file.');
      return;
    }
    try {
      const extracted = await extractDocumentFile(file);
      setUploadedDoc(extracted);
      setFigures(extracted.extractedFigures || []);
    } catch {
      setErrorMsg(`We couldn't read "${file.name}". Please make sure it's a valid Word document (.docx).`);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  // --- Cover Photo generation -----------------------------------------------
  const generateCover = async (art, promptOverride = '') => {
    if (!token) return false;
    setGeneratingCover(true);
    setCoverProgress(14);
    setCoverNotice('');

    const tick = setInterval(() => {
      setCoverProgress((p) => (p < 92 ? p + Math.max(1, Math.round((92 - p) / 5)) : p));
    }, 320);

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
      return true;
    } catch {
      setCoverNotice("We couldn't generate a cover photo automatically this time. You can try again or upload a photo from your computer.");
      return false;
    } finally {
      clearInterval(tick);
      setGeneratingCover(false);
    }
  };

  // --- Analyze & Prepare Preview --------------------------------------------
  const handleAnalyzeArticle = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const rawText = uploadedDoc?.rawText || pastedText.trim();
    const rawHtml = uploadedDoc?.rawHtml || '';
    const extractedFigs = uploadedDoc?.extractedFigures || figures || [];

    if (!rawText || rawText.length < 40) {
      setErrorMsg('Please upload a Word document (.docx) or paste your article text first.');
      return;
    }

    setParsing(true);
    setParseProgress(15);
    setParseStatus('Reading your document…');

    const baseArticle = parseDraftLocally(rawText, extractedFigs, rawHtml);
    let finalArticle = baseArticle;

    let ceiling = 56;
    const ticker = setInterval(() => {
      setParseProgress((p) => (p < ceiling ? p + 2 : p));
    }, 240);

    try {
      setParseProgress(35);
      setParseStatus('Formatting headline, summary & sections…');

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
        // Silently keep clean local formatting if enrichment is momentarily busy
      }

      // Attach extracted charts for instant preview
      const figByIdx = new Map(extractedFigs.map((f) => [f.figureIndex, f]));
      const hydratedBlocks = (finalArticle.blocks || []).map((block) => {
        if (block.type === 'figure' && block.figureIndex && figByIdx.has(block.figureIndex)) {
          return { ...block, src: figByIdx.get(block.figureIndex).dataUrl };
        }
        return block;
      });

      finalArticle = { ...finalArticle, blocks: hydratedBlocks };
      setArticle(finalArticle);
      setCustomCategory(!CATEGORIES.includes(finalArticle.category));
      setCoverPrompt(finalArticle.coverPrompt || '');
      setFigures(extractedFigs);

      // Generate cover photo right away so Preview opens complete
      ceiling = 94;
      setParseProgress(66);
      setParseStatus('Creating cover photo…');
      await generateCover(finalArticle, finalArticle.coverPrompt);

      setParseProgress(100);
      setParseStatus('Ready to preview!');
      setStep(2);
      setViewMode('preview'); // Always open Website Preview FIRST
    } catch (err) {
      if (err.status === 401) {
        handleSignOut();
        setAuthError('Your session expired. Please sign in again.');
      } else {
        setErrorMsg('We had trouble preparing your article. Please try again.');
      }
    } finally {
      clearInterval(ticker);
      setParsing(false);
      setParseProgress(0);
      setParseStatus('');
    }
  };

  // --- Edit helpers ---------------------------------------------------------
  const updateField = (field, value) => {
    setArticle((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  const updateBlock = (index, updater) => {
    setArticle((prev) => {
      if (!prev) return prev;
      const nextBlocks = [...prev.blocks];
      nextBlocks[index] =
        typeof updater === 'function' ? updater(nextBlocks[index]) : { ...nextBlocks[index], ...updater };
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
    setArticle((prev) => (prev ? { ...prev, blocks: prev.blocks.filter((_, idx) => idx !== index) } : prev));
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
      const refIdx = prev.blocks.findIndex((b) => b.type === 'byline' || b.type === 'references');
      const nextBlocks = [...prev.blocks];
      if (refIdx >= 0) nextBlocks.splice(refIdx, 0, newBlock);
      else nextBlocks.push(newBlock);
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
      setCoverNotice('');
    } catch {
      setCoverNotice('Could not read the selected image. Please try another photo.');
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
      setErrorMsg('Could not read the uploaded chart image.');
    }
  };

  // --- Publish directly to Website ------------------------------------------
  const handlePublish = async () => {
    setErrorMsg('');
    if (!article) return;

    if (!article.title?.trim() || !article.author?.trim() || !article.excerpt?.trim()) {
      setViewMode('editor');
      setErrorMsg('Please make sure Headline, Author, and Short Summary are filled in before publishing.');
      return;
    }
    if (!coverImageUrl) {
      setErrorMsg('Please generate or upload a cover photo before publishing.');
      return;
    }

    setPublishing(true);
    try {
      const cleanSlug = slugify(article.slug || article.title);
      await apiCall(
        {
          action: 'publish',
          mode: 'direct',
          article: {
            ...article,
            slug: cleanSlug,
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
      setPublishedMeta({
        title: article.title,
        author: article.author,
        category: article.category,
        date: article.date,
        coverImageUrl,
      });
      setStep(3);
    } catch (err) {
      if (err.status === 401) {
        handleSignOut();
        setAuthError('Your session expired. Please sign in again.');
      } else {
        setErrorMsg("We couldn't publish the article right now. Please try again in a moment.");
      }
    } finally {
      setPublishing(false);
    }
  };

  const resetForNewArticle = () => {
    setUploadedDoc(null);
    setPastedText('');
    setArticle(null);
    setCoverImageUrl('');
    setCoverPrompt('');
    setCoverNotice('');
    setFigures([]);
    setPublishedMeta(null);
    setErrorMsg('');
    setViewMode('preview');
    setStep(1);
  };

  // --- Render ---------------------------------------------------------------
  return (
    <div className="min-h-screen flex flex-col bg-[#051C2C] text-white">
      <Helmet>
        <title>Publish an Article | ESCP Students for Finance</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>

      <Header />

      <main className="flex-1 pt-28 pb-20">
        <div className="container mx-auto px-6 md:px-8 max-w-5xl">
          {/* Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-8 mb-8 border-b border-white/10">
            <div>
              <span className="text-xs uppercase tracking-[0.2em] text-[#C5A059] block mb-2">
                Editorial Portal
              </span>
              <h1 className="text-3xl md:text-4xl font-light tracking-tight text-white">
                Publish an Article
              </h1>
              <p className="text-sm text-gray-400 mt-1">
                Upload your Word document, preview how it looks on the site, and publish in one click.
              </p>
            </div>

            {isUnlocked && (
              <button
                type="button"
                onClick={handleSignOut}
                className="text-xs px-4 py-2 rounded-lg border border-white/15 text-gray-300 hover:text-white hover:border-white/40 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
              >
                Sign out
              </button>
            )}
          </div>

          {/* ======================== SIGN-IN SCREEN ======================== */}
          {!isUnlocked ? (
            <div className="max-w-md mx-auto mt-8">
              <div className="bg-[#042440] border border-white/10 rounded-2xl p-8 shadow-2xl">
                <h2 className="text-2xl font-light text-white mb-2">Team Sign-In</h2>
                <p className="text-sm text-gray-400 mb-6">
                  Enter the editorial team password to upload and publish articles.
                </p>

                <form onSubmit={handleLogin} method="POST" noValidate>
                  <div className="mb-5">
                    <label
                      htmlFor={passwordInputId}
                      className="block text-sm text-gray-300 mb-2 font-medium"
                    >
                      Team password <span aria-hidden="true" className="text-[#C5A059]">*</span>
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
                        placeholder="Enter password"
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
                    {authLoading ? 'Signing in…' : 'Sign In'}
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <>
              {/* ======================== STEP TRACKER ======================== */}
              <nav aria-label="Publishing steps" className="mb-10">
                <ol className="grid grid-cols-3 gap-3 md:gap-6">
                  {[
                    { num: 1, title: 'Upload Document' },
                    { num: 2, title: 'Preview & Edit' },
                    { num: 3, title: 'Published' },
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
                    1. Upload Your Article
                  </h2>
                  <p className="text-sm text-gray-400 mb-6">
                    Drop the Word document (<span className="text-gray-200">.docx</span>) below. We will automatically format the text, tables, charts, and sources, and create a matching cover photo.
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
                          Word (.docx) files with tables and charts are supported automatically
                        </p>
                        <label
                          htmlFor={fileInputId}
                          className="inline-flex items-center justify-center min-h-[46px] px-6 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-sm font-medium text-white cursor-pointer transition-colors"
                        >
                          Choose File
                        </label>
                      </>
                    ) : (
                      <div className="text-left">
                        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                          <div>
                            <span className="text-xs uppercase tracking-wider text-emerald-400 font-medium">
                              File Ready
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
                              Change file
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

                        <div className="grid grid-cols-3 gap-3">
                          <StatChip label="Words" value={uploadedDoc.stats.wordCount.toLocaleString()} />
                          <StatChip label="Tables" value={uploadedDoc.stats.tableCount} />
                          <StatChip label="Charts / Images" value={uploadedDoc.stats.figureCount} />
                        </div>

                        {uploadedDoc.extractedFigures.length > 0 && (
                          <div className="mt-4 pt-4 border-t border-white/10">
                            <p className="text-xs text-gray-400 mb-3">
                              Charts detected in your document:
                            </p>
                            <div className="flex flex-wrap gap-3">
                              {uploadedDoc.extractedFigures.map((fig) => (
                                <div key={fig.figureIndex} className="bg-white rounded-lg p-2 w-40 shadow">
                                  <img src={fig.dataUrl} alt={fig.alt} className="w-full h-20 object-contain" />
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

                  {/* Alternative: Paste text */}
                  <div className="mt-5">
                    <button
                      type="button"
                      onClick={() => setShowPasteBox((v) => !v)}
                      aria-expanded={showPasteBox}
                      className="text-xs text-gray-400 hover:text-white underline underline-offset-4"
                    >
                      {showPasteBox ? 'Hide text box' : 'Or paste article text directly'}
                    </button>
                  </div>

                  {showPasteBox && (
                    <div className="mt-4">
                      <label htmlFor="pasted-article-text" className="block text-sm text-gray-300 mb-2">
                        Paste your article
                      </label>
                      <textarea
                        id="pasted-article-text"
                        rows={10}
                        value={pastedText}
                        onChange={(e) => setPastedText(e.target.value)}
                        placeholder="Paste the full article text here…"
                        className="w-full bg-[#042440] border border-white/15 rounded-xl p-4 text-sm text-gray-200 placeholder-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                      />
                    </div>
                  )}

                  {/* Clean Progress Bar */}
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

                  <div className="mt-8 flex justify-end">
                    <button
                      type="submit"
                      disabled={parsing}
                      className="min-h-[50px] px-8 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] disabled:opacity-60 text-[#051C2C] font-semibold text-sm tracking-wide transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      {parsing ? `Preparing Preview (${parseProgress}%)…` : 'Continue to Preview →'}
                    </button>
                  </div>
                </form>
              )}

              {/* ======================== STEP 2: PREVIEW-FIRST & EDIT ======================== */}
              {step === 2 && article && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
                    <div>
                      <h2
                        ref={headingRef}
                        tabIndex={-1}
                        className="text-2xl font-light text-white scroll-mt-36 focus:outline-none"
                      >
                        2. {viewMode === 'preview' ? 'Website Preview' : 'Edit Article'}
                      </h2>
                      <p className="text-sm text-gray-400">
                        {viewMode === 'preview'
                          ? 'This is how your article will appear on the website. Everything look good? Click Publish below.'
                          : 'Make any quick changes to the headline, details, cover photo, or text below.'}
                      </p>
                    </div>

                    {/* Preview-first tabs */}
                    <div
                      role="tablist"
                      aria-label="Article view"
                      className="inline-flex rounded-xl bg-[#042440] border border-white/10 p-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === 'preview'}
                        onClick={() => setViewMode('preview')}
                        className={`px-5 py-2 rounded-lg text-xs font-medium transition-colors ${
                          viewMode === 'preview'
                            ? 'bg-[#C5A059] text-[#051C2C]'
                            : 'text-gray-300 hover:text-white'
                        }`}
                      >
                        Website Preview
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={viewMode === 'editor'}
                        onClick={() => setViewMode('editor')}
                        className={`px-5 py-2 rounded-lg text-xs font-medium transition-colors ${
                          viewMode === 'editor'
                            ? 'bg-[#C5A059] text-[#051C2C]'
                            : 'text-gray-300 hover:text-white'
                        }`}
                      >
                        Edit Details & Text
                      </button>
                    </div>
                  </div>

                  {viewMode === 'preview' ? (
                    <div className="space-y-8">
                      {/* Article Card & Cover Controls */}
                      <div className="bg-[#042440]/70 border border-white/10 rounded-2xl p-6 md:p-8">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                          <span className="text-xs uppercase tracking-[0.18em] text-[#C5A059]">
                            Article Card & Cover Photo
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={generatingCover}
                              onClick={() => generateCover(article, coverPrompt)}
                              className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs font-medium text-white transition-colors"
                            >
                              {generatingCover ? `Creating Photo (${coverProgress}%)…` : 'Generate New Photo'}
                            </button>
                            <label
                              htmlFor={coverUploadPreviewId}
                              className="px-4 py-2 rounded-lg border border-white/20 hover:border-white/40 text-xs font-medium text-gray-200 cursor-pointer transition-colors"
                            >
                              Upload Own Photo
                            </label>
                            <input
                              id={coverUploadPreviewId}
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/avif"
                              onChange={handleCoverUpload}
                              className="sr-only"
                            />
                          </div>
                        </div>

                        {coverNotice && (
                          <p role="status" className="text-xs text-amber-300 mb-4">
                            {coverNotice}
                          </p>
                        )}

                        <div className="grid md:grid-cols-12 gap-6 items-start">
                          <div className="md:col-span-5">
                            <div className="aspect-video overflow-hidden rounded-xl bg-[#051C2C] border border-white/10 flex items-center justify-center">
                              {generatingCover ? (
                                <div className="text-center p-6 w-full max-w-xs">
                                  <div className="flex items-center justify-between text-xs mb-2">
                                    <span className="text-gray-300">Creating cover photo…</span>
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
                                  className="w-full h-full object-cover filter grayscale hover:grayscale-0 transition-all duration-700"
                                />
                              ) : (
                                <span className="text-xs text-gray-400 px-4 text-center">
                                  No cover photo yet — click Generate New Photo or Upload Own Photo above.
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-gray-500 mt-2">
                              Hover over the photo to preview the color effect on the Articles page.
                            </p>
                          </div>

                          <div className="md:col-span-7">
                            <div className="flex items-center gap-2 mb-2">
                              <span className="text-xs uppercase tracking-wider text-[#C5A059]">
                                {article.category}
                              </span>
                              {article.series && (
                                <>
                                  <span className="text-gray-600">•</span>
                                  <span className="text-xs text-gray-400">{article.series}</span>
                                </>
                              )}
                            </div>
                            <h3 className="text-xl font-medium text-white mb-2.5 leading-snug">
                              {article.title}
                            </h3>
                            <p className="text-sm text-gray-300 leading-relaxed mb-4">
                              {article.excerpt}
                            </p>
                            <div className="flex items-center gap-3 text-xs text-gray-400">
                              <span>{article.author}</span>
                              <span>•</span>
                              <span>{article.date}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Exact Full Article Page Preview */}
                      <div className="bg-[#051C2C] border border-white/15 rounded-2xl p-6 sm:p-10 md:p-14 shadow-2xl">
                        <span className="text-xs uppercase tracking-[0.18em] text-[#C5A059] block mb-8">
                          Full Article Page Preview
                        </span>
                        <div className="max-w-3xl mx-auto">
                          <header className="mb-10 pb-8 border-b border-white/10">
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
                  ) : (
                    /* ======================== SIMPLE EDIT VIEW ======================== */
                    <div className="grid lg:grid-cols-12 gap-8">
                      {/* Left: Details & Cover Photo */}
                      <div className="lg:col-span-5 space-y-6">
                        <section className="bg-[#042440] border border-white/10 rounded-2xl p-6">
                          <h3 className="text-base font-medium text-white mb-4">Cover Photo</h3>
                          <div className="aspect-video mb-4 overflow-hidden rounded-xl bg-[#051C2C] border border-white/10 flex items-center justify-center">
                            {generatingCover ? (
                              <div className="text-center p-6 w-full max-w-xs">
                                <div className="flex items-center justify-between text-xs mb-2">
                                  <span className="text-gray-300">Creating cover photo…</span>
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
                              <img src={coverImageUrl} alt={article.title} className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-xs text-gray-400 p-4 text-center">No cover photo selected</span>
                            )}
                          </div>

                          {coverNotice && <p className="text-xs text-amber-300 mb-3">{coverNotice}</p>}

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={generatingCover}
                              onClick={() => generateCover(article, coverPrompt)}
                              className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] disabled:opacity-50 text-[#051C2C] text-xs font-semibold transition-colors"
                            >
                              {generatingCover ? 'Creating…' : 'Generate New Photo'}
                            </button>
                            <label
                              htmlFor={coverUploadEditId}
                              className="inline-flex items-center justify-center min-h-[42px] px-4 rounded-xl border border-white/20 hover:border-white/40 text-xs font-medium text-gray-200 cursor-pointer transition-colors"
                            >
                              Upload Photo
                            </label>
                            <input
                              id={coverUploadEditId}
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
                              {showPromptEditor ? 'Hide photo description' : 'Describe a different photo'}
                            </button>
                            {showPromptEditor && (
                              <div className="mt-2">
                                <label htmlFor="cover-prompt-input" className="sr-only">
                                  Photo description
                                </label>
                                <textarea
                                  id="cover-prompt-input"
                                  rows={3}
                                  value={coverPrompt}
                                  onChange={(e) => setCoverPrompt(e.target.value)}
                                  placeholder="Describe the kind of cover image you'd like…"
                                  className="w-full bg-[#051C2C] border border-white/15 rounded-xl p-3 text-xs text-gray-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                                />
                              </div>
                            )}
                          </div>
                        </section>

                        <section className="bg-[#042440] border border-white/10 rounded-2xl p-6 space-y-4">
                          <h3 className="text-base font-medium text-white">Article Details</h3>

                          <Field label="Headline" id="art-title" required>
                            <input
                              id="art-title"
                              type="text"
                              value={article.title || ''}
                              onChange={(e) => updateField('title', e.target.value)}
                              className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3.5 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                            />
                          </Field>

                          <Field label="Short Summary (shown on the Articles page)" id="art-excerpt" required>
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
                                    if (e.target.value === '__custom__') setCustomCategory(true);
                                    else updateField('category', e.target.value);
                                  }}
                                  className="w-full min-h-[44px] bg-[#051C2C] border border-white/15 rounded-xl px-3 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#C5A059]"
                                >
                                  {CATEGORIES.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                  <option value="__custom__">Other…</option>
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
                                    aria-label="Back to category list"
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

                            <Field label="Date" id="art-date">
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
                        </section>
                      </div>

                      {/* Right: Article Sections */}
                      <div className="lg:col-span-7 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-base font-medium text-white">Article Content</h3>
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
                  )}

                  {/* Bottom Action Bar */}
                  <div className="mt-10 pt-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="min-h-[46px] px-5 rounded-xl border border-white/15 text-sm text-gray-300 hover:text-white transition-colors"
                    >
                      ← Upload Different File
                    </button>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setViewMode(viewMode === 'preview' ? 'editor' : 'preview')}
                        className="min-h-[46px] px-5 rounded-xl border border-white/20 text-sm text-gray-200 hover:text-white hover:border-white/40 transition-colors"
                      >
                        {viewMode === 'preview' ? 'Edit Details & Text' : 'Back to Preview'}
                      </button>

                      <button
                        type="button"
                        disabled={publishing || generatingCover}
                        onClick={handlePublish}
                        className="min-h-[48px] px-8 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] disabled:opacity-60 text-[#051C2C] font-semibold text-sm tracking-wide transition-colors"
                      >
                        {publishing ? 'Publishing…' : 'Publish to Website →'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ======================== STEP 3: PUBLISHED ======================== */}
              {step === 3 && publishedMeta && (
                <div className="max-w-xl mx-auto bg-[#042440] border border-emerald-500/30 rounded-2xl p-8 md:p-10 text-center">
                  <div className="w-16 h-16 mx-auto mb-5 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-3xl text-emerald-400">
                    ✓
                  </div>
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    className="text-3xl font-light text-white mb-3 focus:outline-none"
                  >
                    Article Uploaded!
                  </h2>
                  <p className="text-gray-300 text-sm leading-relaxed mb-8">
                    Your article has been uploaded and is now being published. Please check the{' '}
                    <strong className="text-white">Articles</strong> page in about a minute to see it live on the website.
                  </p>

                  {/* Clean Article Summary Card */}
                  <div className="text-left bg-[#051C2C] border border-white/10 rounded-xl p-4 mb-8 flex gap-4 items-center">
                    {publishedMeta.coverImageUrl && (
                      <img
                        src={publishedMeta.coverImageUrl}
                        alt={publishedMeta.title}
                        className="w-24 h-16 object-cover rounded-lg shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <span className="text-[11px] uppercase tracking-wider text-[#C5A059] block">
                        {publishedMeta.category}
                      </span>
                      <p className="text-sm font-medium text-white truncate">{publishedMeta.title}</p>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {publishedMeta.author} • {publishedMeta.date}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <Link
                      to="/articles"
                      className="inline-flex items-center justify-center min-h-[48px] px-7 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#051C2C] font-semibold text-sm transition-colors"
                    >
                      Go to Articles Page
                    </Link>
                    <button
                      type="button"
                      onClick={resetForNewArticle}
                      className="min-h-[48px] px-6 rounded-xl border border-white/20 text-sm text-gray-200 hover:text-white transition-colors"
                    >
                      Upload Another Article
                    </button>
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

// --- Clean Subcomponents ----------------------------------------------------

function StatChip({ label, value }) {
  return (
    <div className="bg-[#051C2C] border border-white/10 rounded-xl px-4 py-3">
      <span className="block text-xl font-light text-white">{value}</span>
      <span className="text-[11px] uppercase tracking-wider text-gray-400">{label}</span>
    </div>
  );
}

function Field({ label, id, required, children }) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-300 mb-1.5">
        {label} {required && <span aria-hidden="true" className="text-[#C5A059]">*</span>}
      </label>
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
            aria-label="Move up"
            className="px-2 py-1 text-xs rounded hover:bg-white/10 text-gray-400 hover:text-white disabled:opacity-30"
          >
            ↑
          </button>
          <button
            type="button"
            disabled={index === total - 1}
            onClick={() => onMove(1)}
            aria-label="Move down"
            className="px-2 py-1 text-xs rounded hover:bg-white/10 text-gray-400 hover:text-white disabled:opacity-30"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label="Remove section"
            className="px-2 py-1 text-xs rounded hover:bg-red-500/20 text-gray-400 hover:text-red-300"
          >
            Remove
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
            placeholder="Quote text…"
            value={block.text || ''}
            onChange={(e) => onChange({ text: e.target.value })}
            className="w-full bg-[#051C2C] border border-white/15 rounded-lg p-3 text-sm text-gray-200"
          />
          <input
            type="text"
            aria-label="Quote author"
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
              aria-label="Table source note"
              placeholder="Source note (optional)"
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
              No image attached yet
            </div>
          )}

          <div>
            <label
              htmlFor={fileId}
              className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white cursor-pointer"
            >
              {block.src ? 'Replace Image' : 'Upload Image'}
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
            placeholder="Caption (e.g. Figure 1. …)"
            value={block.caption || ''}
            onChange={(e) => onChange({ caption: e.target.value })}
            className="w-full min-h-[38px] bg-[#051C2C] border border-white/15 rounded-lg px-3 text-xs text-gray-200"
          />
          <input
            type="text"
            aria-label="Figure source"
            placeholder="Source note (optional)"
            value={block.source || ''}
            onChange={(e) => onChange({ source: e.target.value })}
            className="w-full min-h-[38px] bg-[#051C2C] border border-white/10 rounded-lg px-3 text-xs text-gray-400"
          />
        </div>
      )}

      {block.type === 'references' && (
        <div className="space-y-2">
          <p className="text-xs text-gray-400">
            Sources are automatically displayed as clean clickable titles on the website ({(block.items || []).length} sources):
          </p>
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {(block.items || []).map((item, sIdx) => {
              const url = typeof item === 'string' ? item : item.url || '';
              const display = typeof item === 'string' ? formatSourceLabel(item) : item.label || formatSourceLabel(url);
              return (
                <div key={sIdx} className="grid sm:grid-cols-2 gap-2 bg-[#051C2C] p-2 rounded-lg border border-white/10">
                  <input
                    type="text"
                    aria-label={`Source ${sIdx + 1} title`}
                    placeholder="Source title"
                    value={display}
                    onChange={(e) => {
                      const next = [...(block.items || [])];
                      next[sIdx] = { url, label: e.target.value };
                      onChange({ items: next });
                    }}
                    className="bg-transparent border border-white/10 rounded px-2 py-1 text-xs text-gray-200"
                  />
                  <div className="flex gap-1">
                    <input
                      type="url"
                      aria-label={`Source ${sIdx + 1} link`}
                      placeholder="https://…"
                      value={url}
                      onChange={(e) => {
                        const next = [...(block.items || [])];
                        next[sIdx] = { url: e.target.value, label: display };
                        onChange({ items: next });
                      }}
                      className="flex-1 min-w-0 bg-transparent border border-white/10 rounded px-2 py-1 text-xs text-gray-400"
                    />
                    <button
                      type="button"
                      onClick={() => onChange({ items: (block.items || []).filter((_, i) => i !== sIdx) })}
                      aria-label={`Remove source ${sIdx + 1}`}
                      className="px-2 text-xs text-gray-500 hover:text-red-300"
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => onChange({ items: [...(block.items || []), { url: '', label: '' }] })}
            className="text-xs text-[#C5A059] hover:underline"
          >
            + Add source
          </button>
        </div>
      )}
    </div>
  );
}
