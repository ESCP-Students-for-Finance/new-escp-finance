import React from 'react';
import clsx from 'clsx';

export function LeadParagraph({ children, className }) {
  return (
    <p
      className={clsx(
        'border-l-2 border-[#C5A059] pl-5 text-lg md:text-xl text-gray-100 leading-relaxed mb-10 font-light tracking-wide',
        className
      )}
    >
      {children}
    </p>
  );
}
