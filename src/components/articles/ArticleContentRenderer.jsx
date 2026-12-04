import React from 'react';
import { LeadParagraph } from '../ui/LeadParagraph';
import { BodyParagraph } from '../ui/BodyParagraph';
import { SectionHeading } from '../ui/SectionHeading';
import { TableCard } from '../ui/TableCard';
import { QuoteBlock } from '../ui/QuoteBlock';
import { StatGrid, StatCard } from '../ui/StatGrid';
import { ProgressBarCard, ProgressBarRow } from '../ui/ProgressBarCard';
import { formatSourceLabel, getSourceDomain } from '../../utils/articleFormatting';

/**
 * Renders structured JSON article blocks using the exact same UI primitives
 * as the site's hand-coded articles, ensuring pixel-identical presentation
 * both on live article pages and inside the /publish preview.
 */
export function ArticleContentRenderer({ blocks = [] }) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return null;
  }

  return (
    <>
      {blocks.map((block, idx) => {
        if (!block || !block.type) return null;

        switch (block.type) {
          case 'lead':
            return (
              <LeadParagraph key={idx}>
                {block.text}
              </LeadParagraph>
            );

          case 'heading':
            return (
              <SectionHeading key={idx}>
                {block.text}
              </SectionHeading>
            );

          case 'paragraph':
            return (
              <BodyParagraph key={idx}>
                {block.text}
              </BodyParagraph>
            );

          case 'table':
            return (
              <TableCard
                key={idx}
                title={block.title}
                caption={block.caption}
                header={Array.isArray(block.header) ? block.header : []}
                rows={Array.isArray(block.rows) ? block.rows : []}
                className="my-8"
              />
            );

          case 'figure':
            if (!block.src) return null;
            return (
              <figure key={idx} className="my-10">
                <div className="bg-white/95 rounded-2xl p-3 sm:p-4 shadow-lg overflow-hidden">
                  <img
                    src={block.src}
                    alt={block.alt || block.caption || 'Article figure'}
                    className="w-full h-auto rounded-lg"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
                {(block.caption || block.source) && (
                  <figcaption className="mt-3 text-sm text-gray-400">
                    {block.caption && (
                      <span className="font-medium text-gray-200 block">
                        {block.caption}
                      </span>
                    )}
                    {block.source && (
                      <span className="text-xs text-gray-500 block mt-1">
                        {block.source}
                      </span>
                    )}
                  </figcaption>
                )}
              </figure>
            );

          case 'quote':
            return (
              <QuoteBlock key={idx} author={block.author} className="my-8">
                {block.text}
              </QuoteBlock>
            );

          case 'stats':
            if (!Array.isArray(block.items) || block.items.length === 0) return null;
            return (
              <StatGrid key={idx} columns={block.columns || Math.min(block.items.length, 3)} className="my-8">
                {block.items.map((stat, sIdx) => (
                  <StatCard
                    key={sIdx}
                    value={stat.value}
                    label={stat.label}
                    sublabel={stat.sublabel}
                  />
                ))}
              </StatGrid>
            );

          case 'progress':
            if (!Array.isArray(block.items) || block.items.length === 0) return null;
            return (
              <ProgressBarCard key={idx} title={block.title} className="my-8">
                {block.items.map((row, rIdx) => (
                  <ProgressBarRow
                    key={rIdx}
                    label={row.label}
                    value={row.value}
                    percentage={row.percentage}
                    color={row.color}
                  />
                ))}
              </ProgressBarCard>
            );

          case 'byline':
            return (
              <p key={idx} className="text-sm text-gray-400 italic mt-10 pt-6 border-t border-white/10">
                {block.text}
              </p>
            );

          case 'references': {
            const items = Array.isArray(block.items) ? block.items : [];
            if (items.length === 0) return null;
            return (
              <section key={idx} className="mt-12 pt-8 border-t border-white/10">
                <h2 className="text-xl font-light tracking-tight text-white mb-5">
                  {block.heading || 'Sources'}
                </h2>
                <ol className="space-y-2.5 text-sm text-gray-400">
                  {items.map((item, rIdx) => {
                    const url = typeof item === 'string' ? item : item?.url;
                    const rawLabel = typeof item === 'string' ? item : item?.label || item?.url;
                    if (!url && !rawLabel) return null;
                    const isHttp = typeof url === 'string' && /^https?:\/\//i.test(url);
                    const displayLabel = isHttp ? formatSourceLabel(url, rawLabel) : rawLabel;
                    const domain = isHttp ? getSourceDomain(url) : '';
                    return (
                      <li key={rIdx} className="flex items-baseline gap-3">
                        <span className="text-xs text-gray-600 font-mono w-5 shrink-0 text-right">
                          {rIdx + 1}.
                        </span>
                        {isHttp ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-gray-300 hover:text-[#C5A059] transition-colors group"
                          >
                            <span className="underline decoration-white/20 underline-offset-4 group-hover:decoration-[#C5A059]">
                              {displayLabel}
                            </span>
                            {domain && (
                              <span className="ml-2 text-xs text-gray-500">
                                ({domain}) ↗
                              </span>
                            )}
                          </a>
                        ) : (
                          <span>{displayLabel}</span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          }

          default:
            return null;
        }
      })}
    </>
  );
}
