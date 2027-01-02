import { titleOf } from 'atlas-pipeline/languages';
import type { PageBrand as Brand } from 'atlas-pipeline/formats';
import type { ReactNode } from 'react';
import { useWords } from './language.ts';

export function Mark({ brand, size }: { brand: Brand; size: number }) {
  const { tag } = useWords();
  const box = { inlineSize: `${size}px`, blockSize: `${size}px` };
  if (!brand.icon)
    return (
      <span className="mark" style={box} aria-hidden>
        {Array.from(titleOf(brand, tag))[0]}
      </span>
    );
  if (brand.icon.endsWith('.mono.svg'))
    return <span className="mark-mono" style={{ ...box, maskImage: `url(/latest/${brand.icon})` }} aria-hidden />;
  return (
    <img
      className="mark-image"
      data-plate={brand.plate}
      style={box}
      src={`/latest/${brand.icon}`}
      alt=""
      loading="lazy"
    />
  );
}

/** The place of a mark at the head of a page about something without one. */
export function Sign({ children }: { children: ReactNode }) {
  return (
    <span className="sign" aria-hidden>
      {children}
    </span>
  );
}
