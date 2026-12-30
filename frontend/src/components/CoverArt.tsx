import React, { useState } from 'react';

interface CoverArtProps {
  src: string;
  alt: string;
  className?: string;
}

export const CoverArt: React.FC<CoverArtProps> = ({ src, alt, className = '' }) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-[#1b1620] via-[#101016] to-[#070709] border border-white/[0.08] ${className}`}
        aria-label={alt}
      >
        <svg
          className="h-2/5 w-2/5 text-rose-500/70"
          viewBox="0 0 40 40"
          fill="none"
          aria-hidden="true"
        >
          <rect x="6" y="15" width="4" height="10" rx="2" fill="currentColor" opacity="0.6" />
          <rect x="13" y="9" width="4" height="22" rx="2" fill="#f4f4f5" opacity="0.85" />
          <rect x="20" y="5" width="4" height="30" rx="2" fill="currentColor" />
          <rect x="27" y="11" width="4" height="18" rx="2" fill="#f4f4f5" opacity="0.75" />
          <rect x="34" y="16" width="4" height="8" rx="2" fill="#f4f4f5" opacity="0.5" />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`object-cover bg-[#121218] select-none ${className}`}
    />
  );
};
