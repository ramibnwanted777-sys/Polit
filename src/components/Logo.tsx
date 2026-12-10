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
  const textColor = tone === 'dark' ? '#FFFFFF' : '#101828';
  const circleStroke = '#FF7A36';
  const arrowStroke = tone === 'dark' ? '#FFFFFF' : '#101828';

  if (variant === 'icon' || variant === 'mobile') {
    const size = variant === 'mobile' ? 36 : 40;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-label="OrderPilot AI"
      >
        <rect
          width="40"
          height="40"
          rx="10"
          fill={tone === 'dark' ? '#172033' : '#101828'}
        />
        <path
          d="M20 7.5C13.1 7.5 7.5 13.1 7.5 20C7.5 22.9 8.5 25.6 10.2 27.7L8.4 32.2L13.2 30.5C15.2 31.8 17.5 32.5 20 32.5C26.9 32.5 32.5 26.9 32.5 20C32.5 13.1 26.9 7.5 20 7.5Z"
          stroke={circleStroke}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15.5 20H24.5M24.5 20L20.8 16.3M24.5 20L20.8 23.7"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  const width = variant === 'sidebar' ? 160 : 190;
  const height = variant === 'sidebar' ? 36 : 42;

  return (
    <span dir="ltr" className={`inline-flex items-center ${className}`}>
      <svg
        width={width}
        height={height}
        viewBox="0 0 190 42"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="OrderPilot AI"
      >
        {/* Stylized O + speech bubble tail + forward order arrow */}
        <path
          d="M21 5C12.16 5 5 12.16 5 21C5 24.72 6.27 28.14 8.4 30.86L6.2 36.5L12.1 34.4C14.7 36.04 17.74 37 21 37C29.84 37 37 29.84 37 21C37 12.16 29.84 5 21 5Z"
          stroke={circleStroke}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15.2 21H26.8M26.8 21L22.2 16.4M26.8 21L22.2 25.6"
          stroke={arrowStroke}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text
          x="48"
          y="27"
          fill={textColor}
          fontFamily="Plus Jakarta Sans, sans-serif"
          fontWeight="700"
          fontSize="18"
          letterSpacing="-0.02em"
        >
          OrderPilot
        </text>
        <text
          x="144"
          y="27"
          fill="#FF7A36"
          fontFamily="Plus Jakarta Sans, sans-serif"
          fontWeight="700"
          fontSize="18"
        >
          AI
        </text>
      </svg>
    </span>
  );
};
