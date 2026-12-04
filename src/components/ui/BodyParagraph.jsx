import React from 'react';
import clsx from 'clsx';
import { splitLongParagraph } from '../../utils/articleFormatting';

export function BodyParagraph({ children, className }) {
  // Automatically break giant wall-of-text string paragraphs into crisp editorial chunks
  if (typeof children === 'string') {
    const chunks = splitLongParagraph(children);
    if (chunks.length > 1) {
      return (
        <>
          {chunks.map((chunk, idx) => (
            <p
              key={idx}
              className={clsx(
                'text-[17px] text-gray-300 leading-[1.82] mb-6 font-normal',
                className
              )}
            >
              {chunk}
            </p>
          ))}
        </>
      );
    }
  }

  return (
    <p
      className={clsx(
        'text-[17px] text-gray-300 leading-[1.82] mb-6 font-normal',
        className
      )}
    >
      {children}
    </p>
  );
}
