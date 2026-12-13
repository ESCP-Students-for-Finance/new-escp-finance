
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
// Import legacy site data
import { articles as legacyArticles, researchProjects } from '../src/data/siteData.js';

// Resolve paths
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '../dist');
const INDEX_HTML = path.resolve(DIST_DIR, 'index.html');
const DYNAMIC_ARTICLES_DIR = path.resolve(__dirname, '../src/content/articles');

function loadAllArticles() {
    const dynamicArticles = [];
    if (fs.existsSync(DYNAMIC_ARTICLES_DIR)) {
        for (const file of fs.readdirSync(DYNAMIC_ARTICLES_DIR)) {
            if (!file.endsWith('.json')) continue;
            try {
                const raw = fs.readFileSync(path.join(DYNAMIC_ARTICLES_DIR, file), 'utf-8');
                const parsed = JSON.parse(raw);
                if (parsed && parsed.slug && parsed.title) {
                    dynamicArticles.push(parsed);
                }
            } catch (err) {
                console.warn(`Skipping invalid article JSON ${file}:`, err.message);
            }
        }
    }
    const dynamicSlugs = new Set(dynamicArticles.map((a) => a.slug));
    return [
        ...dynamicArticles,
        ...legacyArticles.filter((a) => !dynamicSlugs.has(a.slug)),
    ];
}

const articles = loadAllArticles();

// Prefer explicit SITE_URL, otherwise Vercel's stable production domain (e.g. escpstudentsforfinance.vercel.app),
// then deployment URL, then default canonical Vercel URL.
const normalizeOrigin = (val) => {
    const trimmed = String(val || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

const SITE_URL =
    normalizeOrigin(process.env.VITE_SITE_URL) ||
    normalizeOrigin(process.env.SITE_URL) ||
    normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL) ||
    normalizeOrigin(process.env.VERCEL_URL) ||
    'https://escpstudentsforfinance.vercel.app';

async function prerender() {
    console.log('Starting prerender...');

    if (!fs.existsSync(INDEX_HTML)) {
        console.error('Error: dist/index.html not found. Run "npm run build" first.');
        process.exit(1);
    }

    const template = fs.readFileSync(INDEX_HTML, 'utf-8');

    const escapeHtml = (str) =>
        String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');

    // Helper function to render a set of items
    const renderItems = (items, basePath) => {
        for (const item of items) {
            const slug = String(item.slug || '').replace(/[^a-z0-9-]/gi, '');
            if (!slug) continue;
            const itemDir = path.join(DIST_DIR, basePath, slug);

            if (!fs.existsSync(itemDir)) {
                fs.mkdirSync(itemDir, { recursive: true });
            }

            const safeTitle = escapeHtml(item.title);
            const safeExcerpt = escapeHtml(item.excerpt);
            const safeImage = /^\/[a-zA-Z0-9/._-]+$/.test(String(item.image || '')) ? item.image : '';

            // Replace meta tags in valid HTML
            const ogTags = `
      <title>${safeTitle} | ESCP Students for Finance</title>
      <meta name="description" content="${safeExcerpt}" />
      <meta property="og:type" content="article" />
      <meta property="og:url" content="${SITE_URL}/${basePath}/${slug}" />
      <meta property="og:title" content="${safeTitle}" />
      <meta property="og:description" content="${safeExcerpt}" />
      <meta property="og:image" content="${SITE_URL}${safeImage}" />
      <meta property="twitter:card" content="summary_large_image" />
      <meta property="twitter:url" content="${SITE_URL}/${basePath}/${slug}" />
      <meta property="twitter:title" content="${safeTitle}" />
      <meta property="twitter:description" content="${safeExcerpt}" />
      <meta property="twitter:image" content="${SITE_URL}${safeImage}" />
    `;

            // Inject into <head>
            // We look for the closing </head> tag and prepend our tags
            let htmlWithMeta = template.replace('</head>', `${ogTags}</head>`);

            // Fix relative paths for assets since we are 2 levels deep
            htmlWithMeta = htmlWithMeta.replace(/src="\.\//g, 'src="../../');
            htmlWithMeta = htmlWithMeta.replace(/href="\.\//g, 'href="../../');

            const finalPath = path.join(itemDir, 'index.html');
            fs.writeFileSync(finalPath, htmlWithMeta);

            console.log(`Prerendered: ${basePath}/${slug}/index.html`);
        }
    };

    // Render Articles
    console.log('Rendering Articles...');
    renderItems(articles, 'articles');

    // Render Research Projects
    console.log('Rendering Research Projects...');
    renderItems(researchProjects, 'research');

    console.log('Prerender complete.');
}

prerender();
