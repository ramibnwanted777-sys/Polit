import React from 'react';

interface LogoProps {
  variant?: 'full' | 'sidebar' | 'icon' | 'mobile';
  tone?: 'dark' | 'light';
  className?: string;
}

export const OrderPilotLogo: React.FC<LogoProps> = ({
  variant = 'full',
  tone = 'light',
  className = '',
}) => {
  const isDarkSurface = tone === 'dark';

  const emblem = (size: number) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        width="40"
        height="40"
        rx="10"
        fill={isDarkSurface ? '#1E293B' : '#101828'}
      />
      <path
        d="M20 8C13.37 8 8 13.37 8 20C8 22.84 8.99 25.45 10.64 27.51L8.92 31.8L13.43 30.18C15.36 31.34 17.6 32 20 32C26.63 32 32 26.63 32 20C32 13.37 26.63 8 20 8Z"
        stroke="#FF7A36"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15.2 20H24.8M24.8 20L21 16.2M24.8 20L21 23.8"
        stroke="#FFFFFF"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  if (variant === 'icon') {
    return (
      <span
        dir="ltr"
        className={`inline-flex items-center justify-center shrink-0 ${className}`}
        aria-label="OrderPilot AI"
      >
        {emblem(36)}
      </span>
    );
  }

  const iconSize = variant === 'mobile' ? 28 : variant === 'sidebar' ? 32 : 38;
  const wordSizeClass =
    variant === 'mobile'
      ? 'text-[15px]'
      : variant === 'sidebar'
      ? 'text-[16px]'
      : 'text-[19px]';

  return (
    <span
      dir="ltr"
      className={`inline-flex items-center gap-2.5 shrink-0 select-none ${className}`}
      aria-label="OrderPilot AI"
    >
      {emblem(iconSize)}
      <span
        className={`font-bold tracking-tight whitespace-nowrap leading-none ${wordSizeClass} ${
          isDarkSurface ? 'text-white' : 'text-[#101828]'
        }`}
      >
        OrderPilot <span className="text-[#FF7A36]">AI</span>
      </span>
    </span>
  );
};
