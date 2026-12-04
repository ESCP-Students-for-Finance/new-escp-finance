import React from 'react';
import { Link } from 'react-router-dom';
import { ArticleMeta } from './ArticleMeta';
import { RelatedArticlesSection } from './RelatedArticlesSection';

export function ArticleLayout({ article, relatedArticles = [] }) {
  return (
    <>
      {/* Article Content */}
      <article className="flex-1 pt-28 pb-20">
        <div className="container mx-auto px-6 sm:px-8 max-w-3xl">
          {/* Back Link */}
          <Link
            to="/articles"
            className="text-sm text-gray-400 hover:text-[#C5A059] transition-colors mb-8 inline-block"
          >
            ← Back to Articles
          </Link>

          {/* Header + meta */}
          <header className="mb-10 pb-8 border-b border-white/10">
            <ArticleMeta
              category={article.category}
              readTime={article.readTime}
              title={article.title}
              author={article.author}
              date={article.date}
              series={article.series}
            />
          </header>

          {/* Body */}
          <div className="prose prose-invert max-w-none">
            {article.content}
          </div>

          {/* Related */}
          {relatedArticles.length > 0 && (
            <RelatedArticlesSection
              currentSlug={article.slug}
              articles={relatedArticles}
            />
          )}
        </div>
      </article>
    </>
  );
}
