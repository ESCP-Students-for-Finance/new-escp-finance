import mammoth from 'mammoth';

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

    // Build a readable plain-text summary for diagnostics
    const tmp = document.createElement('div');
    tmp.innerHTML = htmlWithMarkers;
    const rawText = (tmp.textContent || tmp.innerText || '').trim();
    const tableCount = tmp.querySelectorAll('table').length;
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
 * Deterministic local parser fallback (used in Offline Preview Mode or if AI parsing is skipped).
 * Handles plain text/markdown with headings, pipe tables, figures, "Written by ...", and References URLs.
 */
export function parseDraftLocally(rawText, extractedFigures = []) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const isoDate = now.toISOString().slice(0, 10);
  const year = now.getFullYear();

  // ISO week
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = String(Math.ceil(((d - yearStart) / 86400000 + 1) / 7)).padStart(2, '0');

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
        references.push({ url: line, label: line });
      } else {
        references.push({ url: '', label: line });
      }
      i++;
      continue;
    }

    // Byline
    const byMatch = line.match(/^written by\s+(.+)$/i);
    if (byMatch) {
      author = byMatch[1].trim();
      blocks.push({ type: 'byline', text: line });
      i++;
      continue;
    }

    // Figure placeholder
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

    // Table title followed by pipe rows
    if (/^table\s+\d+/i.test(line) && lines[i + 1]?.startsWith('|')) {
      const tableTitle = line;
      i++;
      const tableRows = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        const cells = lines[i]
          .split('|')
          .map((c) => c.trim())
          .filter(Boolean);
        // Skip markdown divider rows like | --- | --- |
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

    // Short standalone line without trailing period -> section heading
    if (line.length < 110 && !/[.!?]$/.test(line) && !/^source\s*:/i.test(line) && !/^figure\s+\d+/i.test(line)) {
      blocks.push({ type: 'heading', text: line });
      i++;
      continue;
    }

    if (!firstParagraph && line.length > 60) {
      firstParagraph = line;
    }
    blocks.push({ type: 'paragraph', text: line });
    i++;
  }

  if (references.length > 0) {
    blocks.push({ type: 'references', heading: 'References', items: references });
  }

  // Prepend a clean LeadParagraph
  blocks.unshift({ type: 'lead', text: title.toUpperCase() });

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
    coverPrompt: `Editorial financial magazine cover photography inspired by "${title}", deep midnight navy and warm gold architectural lighting, Financial Times aesthetic, no text, no logos.`,
    blocks,
  };
}
