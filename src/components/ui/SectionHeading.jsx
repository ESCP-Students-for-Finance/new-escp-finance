import React from 'react';
import clsx from 'clsx';

export function SectionHeading({ children, className }) {
  return (
    <h2
      className={clsx(
        'text-2xl md:text-[28px] font-light tracking-tight text-white mt-12 mb-5 pb-2.5 border-b border-white/10',
        className
      )}
    >
      {children}
    </h2>
  );
}
