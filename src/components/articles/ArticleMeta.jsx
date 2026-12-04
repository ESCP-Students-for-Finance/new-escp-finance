import React from 'react';

export function ArticleMeta({ category, readTime, title, author, date, series }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {category && (
          <span className="text-xs uppercase tracking-[0.18em] text-[#C5A059] font-medium">
            {category}
          </span>
        )}
        {series && (
          <>
            <span className="text-xs text-gray-600">•</span>
            <span className="text-xs tracking-wide text-gray-400">{series}</span>
          </>
        )}
        {readTime && (
          <>
            <span className="text-xs text-gray-600">•</span>
            <span className="text-xs text-gray-400">{readTime}</span>
          </>
        )}
      </div>
      <h1 className="text-3xl sm:text-4xl md:text-[42px] font-light tracking-tight text-white leading-[1.18] mb-6">
        {title}
      </h1>
      <div className="flex flex-wrap items-center gap-3 text-sm text-gray-400">
        {author && <span>By <span className="text-gray-200">{author}</span></span>}
        {date && (
          <>
            <span className="text-gray-600">•</span>
            <span>{date}</span>
          </>
        )}
      </div>
    </>
  );
}
