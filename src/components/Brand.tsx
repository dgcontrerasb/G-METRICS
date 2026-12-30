import React from 'react';

/** El nombre tallado en oro, con el mismo relieve de la G del logo. La altura la pone cada lugar. */
export const Brand: React.FC<{ className?: string; alt?: string }> = ({ className = '', alt = 'G METRICS' }) => (
  <img className={`gx-word ${className}`.trim()} src="/marca.webp" width={660} height={118} alt={alt} draggable={false} />
);
