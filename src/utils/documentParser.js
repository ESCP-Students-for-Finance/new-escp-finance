import mammoth from 'mammoth';
import { formatSourceLabel, splitLongParagraph } from './articleFormatting';

/**
 * Resize and compress a base64 image data URL in the browser so cover images
 * stay lightweight (<500 KB) and fit comfortably in serverless payloads.
 */
export async function compressImageDataUrl(dataUrl, { maxWidth = 1440, quality = 0.86, preferType = 'image/jpeg' } = {}) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = img.width > maxWidth ? maxWidth / img.width : 1;
      const width = Math.round(img.width * scale);
      const height = Math.round(img.height * scale);

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }

      // Preserve crisp white background when converting transparent PNGs to JPEG
      if (preferType === 'image/jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(img, 0, 0, width, height);

      try {
        const compressed = canvas.toDataURL(preferType, quality);
        resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Convert an uploaded File object to a base64 data URL.
 */
export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Extract clean HTML, plain text, tables, and embedded charts/figures from a .docx, .md, or .txt file.
 * Embedded images in .docx are replaced in the HTML with [[FIGURE_1]], [[FIGURE_2]], etc.,
 * so the AI parser places them at their exact document positions.
 */
export async function extractDocumentFile(file) {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.docx')) {
    const arrayBuffer = await file.arrayBuffer();
    const extractedFigures = [];

    const result = await mammoth.convertToHtml(
      { arrayBuffer },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          const base64 = await image.read('base64');
          const mimeType = image.contentType || 'image/png';
          const rawDataUrl = `data:${mimeType};base64,${base64}`;
          // Keep PNG for crisp charts/figures, only cap huge widths
          const optimizedUrl = await compressImageDataUrl(rawDataUrl, {
            maxWidth: 1600,
            quality: 0.92,
            preferType: mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
          });
          const figureIndex = extractedFigures.length + 1;
          const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
          extractedFigures.push({
            figureIndex,
            filename: `figure-${figureIndex}.${ext}`,
            alt: image.altText || `Figure ${figureIndex}`,
            mimeType,
            dataUrl: optimizedUrl,
          });
          return { src: `[[FIGURE_${figureIndex}]]` };
        }),
      }
    );

    // Replace <img src="[[FIGURE_N]]" ... /> with explicit paragraph markers for Gemini
    const htmlWithMarkers = result.value.replace(
      /<img[^>]*src="(\[\[FIGURE_\d+\]\])"[^>]*\/?>/gi,
      '\n<p>$1</p>\n'
    );

    // Parse into an inert document via DOMParser so no scripts or event handlers in uploaded docs can ever execute
    const parsedDoc = new DOMParser().parseFromString(htmlWithMarkers, 'text/html');
    const rawText = (parsedDoc.body?.textContent || '').trim();
    const tableCount = parsedDoc.querySelectorAll('table').length;
    const wordCount = rawText.split(/\s+/).filter(Boolean).length;

    return {
      fileName: file.name,
      rawHtml: htmlWithMarkers,
      rawText,
      extractedFigures,
      stats: {
        wordCount,
        tableCount,
        figureCount: extractedFigures.length,
      },
    };
  }

  // Plain text or Markdown fallback
  const text = await file.text();
  const tableMatches = text.match(/^\|.+\|$/gm) || [];
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;

  return {
    fileName: file.name,
    rawHtml: '',
    rawText: text.trim(),
    extractedFigures: [],
    stats: {
      wordCount,
      tableCount: tableMatches.length > 0 ? 1 : 0,
      figureCount: 0,
    },
  };
}

/**
 * Helper to create a clean URL slug.
 */
export function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

/**
 * Deterministic local parser fallback (used in Offline Preview Mode or if all Gemini models return 503).
 * When `rawHtml` from mammoth (.docx) is available, parses exact HTML headings, paragraphs, <table>s,
 * embedded [[FIGURE_N]] markers, bylines, and reference links directly.
 */
export function parseDraftLocally(rawText, extractedFigures = [], rawHtml = '') {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const isoDate = now.toISOString().slice(0, 10);
  const year = now.getFullYear();

  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = String(Math.ceil(((d - yearStart) / 86400000 + 1) / 7)).padStart(2, '0');

  // If we have clean HTML from mammoth (.docx), parse DOM nodes directly so tables & headings stay intact
  if (rawHtml && typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(`<div>${rawHtml}</div>`, 'text/html');
    const nodes = Array.from(doc.body.firstChild?.children || []);
    if (nodes.length > 0) {
      let title = '';
      let author = 'ESCP Students for Finance';
      let firstParagraph = '';
      let inReferences = false;
      let pendingTableTitle = '';
      const blocks = [];
      const references = [];

      const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();

      for (let idx = 0; idx < nodes.length; idx++) {
        const el = nodes[idx];
        const tag = el.tagName.toLowerCase();

        if (tag === 'table') {
          const trs = Array.from(el.querySelectorAll('tr'));
          const matrix = trs
            .map((tr) => Array.from(tr.querySelectorAll('th,td')).map((c) => textOf(c)))
            .filter((row) => row.some(Boolean));
          if (matrix.length >= 2) {
            let caption = '';
            const nextEl = nodes[idx + 1];
            if (nextEl && nextEl.tagName.toLowerCase() === 'p' && /^source\s*:/i.test(textOf(nextEl))) {
              caption = textOf(nextEl);
              idx++;
            }
            blocks.push({
              type: 'table',
              title: pendingTableTitle || 'Table',
              header: matrix[0],
              rows: matrix.slice(1),
              caption,
            });
            pendingTableTitle = '';
          }
          continue;
        }

        const text = textOf(el);
        if (!text) continue;

        if (!title) {
          title = text;
          continue;
        }

        if (/^(references|sources)\s*:?$/i.test(text)) {
          inReferences = true;
          continue;
        }

        if (inReferences) {
          const anchors = Array.from(el.querySelectorAll('a[href]'));
          if (anchors.length > 0) {
            for (const a of anchors) {
              const href = a.getAttribute('href') || '';
              references.push({ url: href, label: formatSourceLabel(href, textOf(a)) });
            }
          } else {
            const urls = text.match(/https?:\/\/\S+/g);
            if (urls) {
              urls.forEach((u) => references.push({ url: u, label: formatSourceLabel(u) }));
            } else {
              references.push({ url: '', label: text });
            }
          }
          continue;
        }

        const byMatch = text.match(/^written by\s+(.+)$/i);
        if (byMatch) {
          author = byMatch[1].trim();
          blocks.push({ type: 'byline', text });
          continue;
        }

        const figMatch = text.match(/^\[\[FIGURE_(\d+)\]\]$/);
        if (figMatch) {
          const figIndex = Number(figMatch[1]);
          const figObj = extractedFigures.find((f) => f.figureIndex === figIndex);
          let caption = '';
          let source = '';
          // Skip any blank paragraphs between image and its Figure caption / Source line
          let look = idx + 1;
          while (look < nodes.length && !textOf(nodes[look])) look++;
          if (look < nodes.length && /^figure\s+\d+/i.test(textOf(nodes[look]))) {
            caption = textOf(nodes[look]);
            idx = look;
            look = idx + 1;
            while (look < nodes.length && !textOf(nodes[look])) look++;
          }
          if (look < nodes.length && /^source\s*:/i.test(textOf(nodes[look]))) {
            source = textOf(nodes[look]);
            idx = look;
          }
          blocks.push({
            type: 'figure',
            figureIndex: figIndex,
            src: figObj?.dataUrl || '',
            alt: caption || figObj?.alt || `Figure ${figIndex}`,
            caption,
            source,
          });
          continue;
        }

        // Attach stray "Figure N." / "Source:" lines to an immediately preceding figure block
        if (/^figure\s+\d+/i.test(text) && blocks.length > 0 && blocks[blocks.length - 1].type === 'figure' && !blocks[blocks.length - 1].caption) {
          blocks[blocks.length - 1].caption = text;
          blocks[blocks.length - 1].alt = text;
          continue;
        }
        if (/^source\s*:/i.test(text) && blocks.length > 0 && blocks[blocks.length - 1].type === 'figure' && !blocks[blocks.length - 1].source) {
          blocks[blocks.length - 1].source = text;
          continue;
        }

        if (/^table\s+\d+/i.test(text) && nodes[idx + 1]?.tagName?.toLowerCase() === 'table') {
          pendingTableTitle = text;
          continue;
        }

        if (
          /^h[1-4]$/.test(tag) ||
          (tag === 'p' && text.length < 110 && !/[.!?]$/.test(text) && !/^source\s*:/i.test(text))
        ) {
          blocks.push({ type: 'heading', text });
          continue;
        }

        if (!firstParagraph && text.length > 60) {
          firstParagraph = text;
        }
        for (const chunk of splitLongParagraph(text)) {
          blocks.push({ type: 'paragraph', text: chunk });
        }
      }

      if (references.length > 0) {
        blocks.push({ type: 'references', heading: 'Sources', items: references });
      }

      blocks.unshift({ type: 'lead', text: title || 'Untitled Article' });

      const excerpt =
        firstParagraph.length > 210
          ? firstParagraph.slice(0, 207).replace(/\s+\S*$/, '') + '…'
          : firstParagraph || title;

      return {
        title: title || 'Untitled Article',
        excerpt,
        category: 'M&A',
        series: `Market Momentum | Week ${week}`,
        author,
        date: dateStr,
        publishedAt: isoDate,
        slug: slugify(`${(title || 'article').slice(0, 52)}-${year}`),
        coverPrompt: `Editorial financial magazine cover photograph inspired by "${title}", deep midnight navy (#051C2C) and warm gold (#C5A059) architectural lighting, Financial Times aesthetic, no text, no logos.`,
        blocks,
      };
    }
  }

  // Plain text / Markdown fallback
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const title = lines[0] || 'Untitled Article';
  let author = 'ESCP Students for Finance';
  const blocks = [];
  const references = [];
  let inReferences = false;
  let firstParagraph = '';

  let i = 1;
  while (i < lines.length) {
    const line = lines[i];

    if (/^(references|sources)\s*:?$/i.test(line)) {
      inReferences = true;
      i++;
      continue;
    }

    if (inReferences) {
      if (/^https?:\/\//i.test(line)) {
        references.push({ url: line, label: formatSourceLabel(line) });
      } else {
        references.push({ url: '', label: line });
      }
      i++;
      continue;
    }

    const byMatch = line.match(/^written by\s+(.+)$/i);
    if (byMatch) {
      author = byMatch[1].trim();
      blocks.push({ type: 'byline', text: line });
      i++;
      continue;
    }

    const figMatch = line.match(/^\[\[FIGURE_(\d+)\]\]$/);
    if (figMatch) {
      const figIndex = Number(figMatch[1]);
      const figObj = extractedFigures.find((f) => f.figureIndex === figIndex);
      let caption = '';
      let source = '';
      if (lines[i + 1] && /^figure\s+\d+/i.test(lines[i + 1])) {
        caption = lines[i + 1];
        i++;
      }
      if (lines[i + 1] && /^source\s*:/i.test(lines[i + 1])) {
        source = lines[i + 1];
        i++;
      }
      blocks.push({
        type: 'figure',
        figureIndex: figIndex,
        src: figObj?.dataUrl || '',
        alt: caption || figObj?.alt || `Figure ${figIndex}`,
        caption,
        source,
      });
      i++;
      continue;
    }

    if (/^table\s+\d+/i.test(line) && lines[i + 1]?.startsWith('|')) {
      const tableTitle = line;
      i++;
      const tableRows = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        const cells = lines[i]
          .split('|')
          .map((c) => c.trim())
          .filter(Boolean);
        if (cells.length > 0 && !cells.every((c) => /^-+$/.test(c))) {
          tableRows.push(cells);
        }
        i++;
      }
      let caption = '';
      if (lines[i] && /^source\s*:/i.test(lines[i])) {
        caption = lines[i];
        i++;
      }
      if (tableRows.length >= 2) {
        blocks.push({
          type: 'table',
          title: tableTitle,
          header: tableRows[0],
          rows: tableRows.slice(1),
          caption,
        });
      }
      continue;
    }

    if (line.length < 110 && !/[.!?]$/.test(line) && !/^source\s*:/i.test(line) && !/^figure\s+\d+/i.test(line)) {
      blocks.push({ type: 'heading', text: line });
      i++;
      continue;
    }

    if (!firstParagraph && line.length > 60) {
      firstParagraph = line;
    }
    for (const chunk of splitLongParagraph(line)) {
      blocks.push({ type: 'paragraph', text: chunk });
    }
    i++;
  }

  if (references.length > 0) {
    blocks.push({ type: 'references', heading: 'Sources', items: references });
  }

  blocks.unshift({ type: 'lead', text: title });

  const excerpt =
    firstParagraph.length > 210
      ? firstParagraph.slice(0, 207).replace(/\s+\S*$/, '') + '…'
      : firstParagraph || title;

  return {
    title,
    excerpt,
    category: 'M&A',
    series: `Market Momentum | Week ${week}`,
    author,
    date: dateStr,
    publishedAt: isoDate,
    slug: slugify(`${title.slice(0, 52)}-${year}`),
    coverPrompt: `Editorial financial magazine cover photograph inspired by "${title}", deep midnight navy (#051C2C) and warm gold (#C5A059) architectural lighting, Financial Times aesthetic, no text, no logos.`,
    blocks,
  };
}
