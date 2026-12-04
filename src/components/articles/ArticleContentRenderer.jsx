import React from 'react';
import { LeadParagraph } from '../ui/LeadParagraph';
import { BodyParagraph } from '../ui/BodyParagraph';
import { SectionHeading } from '../ui/SectionHeading';
import { TableCard } from '../ui/TableCard';
import { QuoteBlock } from '../ui/QuoteBlock';
import { StatGrid, StatCard } from '../ui/StatGrid';
import { ProgressBarCard, ProgressBarRow } from '../ui/ProgressBarCard';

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
                className="mb-8"
              />
            );

          case 'figure':
            if (!block.src) return null;
            return (
              <figure key={idx} className="mb-8">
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
                      <span className="font-medium text-gray-300 block">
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
              <QuoteBlock key={idx} author={block.author} className="mb-8">
                {block.text}
              </QuoteBlock>
            );

          case 'stats':
            if (!Array.isArray(block.items) || block.items.length === 0) return null;
            return (
              <StatGrid key={idx} columns={block.columns || Math.min(block.items.length, 3)} className="mb-8">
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
              <ProgressBarCard key={idx} title={block.title} className="mb-8">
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
              <BodyParagraph key={idx} className="text-gray-400 italic mt-8">
                {block.text}
              </BodyParagraph>
            );

          case 'references': {
            const items = Array.isArray(block.items) ? block.items : [];
            if (items.length === 0) return null;
            return (
              <React.Fragment key={idx}>
                <SectionHeading>{block.heading || 'References'}</SectionHeading>
                <ul className="text-sm text-gray-400 space-y-2 mb-8 break-all">
                  {items.map((item, rIdx) => {
                    const url = typeof item === 'string' ? item : item?.url;
                    const label = typeof item === 'string' ? item : item?.label || item?.url;
                    if (!url && !label) return null;
                    const isHttp = typeof url === 'string' && /^https?:\/\//i.test(url);
                    return (
                      <li key={rIdx}>
                        {isHttp ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#C5A059] hover:underline"
                          >
                            {label}
                          </a>
                        ) : (
                          <span>{label}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </React.Fragment>
            );
          }

          default:
            return null;
        }
      })}
    </>
  );
}
