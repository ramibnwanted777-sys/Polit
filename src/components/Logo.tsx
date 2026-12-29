import React, { useId } from 'react';

interface LogoProps {
  variant?: 'full' | 'sidebar' | 'icon' | 'mobile' | 'stacked';
  tone?: 'dark' | 'light';
  className?: string;
}

/**
 * OrderPilot AI brand mark: interlocked O + P monogram with a paper plane.
 * Light tone (#121A2D / #214FD8) for light backgrounds.
 * Dark tone (white / #7EA2FF) for dark backgrounds.
 */
export const OrderPilotLogo: React.FC<LogoProps> = ({
  variant = 'full',
  tone = 'light',
  className = '',
}) => {
  const markId = useId().replace(/:/g, '');
  const markColor = tone === 'dark' ? '#FFFFFF' : '#121A2D';
  const wordColor = tone === 'dark' ? '#FFFFFF' : '#121A2D';
  const aiColor = tone === 'dark' ? '#8FB0FF' : '#214FD8';

  const MarkSvg: React.FC<{ size: number }> = ({ size }) => (
    <svg
      width={size}
      height={Math.round((size * 96) / 132)}
      viewBox="0 0 132 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <g
        fill="none"
        stroke={markColor}
        strokeWidth="13"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="34" cy="40" r="22" />
        <circle cx="78" cy="40" r="22" />
        <path d="M78 62 V 86" />
      </g>
      <g fill={markColor}>
        <path d="M95 29 L66 40.5 L77 45 Z" />
        <path d="M95 29 L78 47 L82 57.5 Z" />
      </g>
      <defs>
        <title>{`OrderPilot AI ${markId}`}</title>
      </defs>
    </svg>
  );

  if (variant === 'icon' || variant === 'mobile') {
    const size = variant === 'mobile' ? 36 : 40;
    return (
      <span dir="ltr" className={`inline-flex items-center justify-center ${className}`}>
        <MarkSvg size={size} />
      </span>
    );
  }

  if (variant === 'stacked') {
    return (
      <span dir="ltr" className={`inline-flex flex-col items-center gap-1 ${className}`}>
        <MarkSvg size={96} />
        <span className="font-extrabold tracking-tight leading-none text-[26px]" style={{ fontFamily: "'Plus Jakarta Sans', 'Cairo', sans-serif" }}>
          <span style={{ color: wordColor }}>Orderpilot</span>{' '}
          <span style={{ color: aiColor }}>AI</span>
        </span>
      </span>
    );
  }

  const isSidebar = variant === 'sidebar';
  const markSize = isSidebar ? 44 : 54;
  const textClass = isSidebar ? 'text-[19px]' : 'text-[23px]';

  return (
    <span dir="ltr" className={`inline-flex items-center gap-2 ${className}`}>
      <MarkSvg size={markSize} />
      <span
        className={`font-extrabold tracking-tight leading-none whitespace-nowrap ${textClass}`}
        style={{ fontFamily: "'Plus Jakarta Sans', 'Cairo', sans-serif" }}
      >
        <span style={{ color: wordColor }}>Orderpilot</span>{' '}
        <span style={{ color: aiColor }}>AI</span>
      </span>
    </span>
  );
};
