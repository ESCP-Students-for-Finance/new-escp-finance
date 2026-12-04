import { articles as legacyArticles } from './siteData';

// Auto-discover structured JSON articles created via the /publish portal (or manually).
// Each file in src/content/articles/<slug>.json is picked up automatically at build time.
const articleModules = import.meta.glob('../content/articles/*.json', { eager: true });

const dynamicEntries = Object.values(articleModules)
  .map((mod) => mod?.default || mod)
  .filter((entry) => entry && entry.slug && entry.title)
  .sort((a, b) => {
    const da = Date.parse(a.publishedAt || a.date || '') || 0;
    const db = Date.parse(b.publishedAt || b.date || '') || 0;
    return db - da;
  });

const dynamicMetadata = dynamicEntries.map((entry) => {
  const copy = { ...entry };
  delete copy.blocks;
  return copy;
});
const dynamicSlugs = new Set(dynamicMetadata.map((a) => a.slug));

// Combined list: newest JSON articles first, followed by legacy siteData articles
export const allArticles = [
  ...dynamicMetadata,
  ...legacyArticles.filter((a) => !dynamicSlugs.has(a.slug)),
];

// Map of slug -> full JSON article (including `blocks`) for ArticleDetailPage
export const dynamicArticleMap = Object.fromEntries(
  dynamicEntries.map((entry) => [entry.slug, entry])
);
