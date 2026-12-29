import React, { useEffect } from 'react';
import { Loader2, X } from 'lucide-react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  type = 'button',
  ...rest
}) => {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-xl transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#214FD8] focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer active:scale-[0.98]';

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-[#214FD8] text-white hover:bg-[#1B41B8] shadow-xs',
    secondary:
      'bg-[#F1F5F9] text-[#121A2D] hover:bg-[#E2E8F0] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:hover:bg-[#2A3950]',
    outline:
      'bg-transparent border border-[#E5E7EB] dark:border-[#263247] text-[#121A2D] dark:text-[#F8FAFC] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]',
    danger:
      'bg-[#E5484D] text-white hover:bg-[#CE363B]',
    ghost:
      'bg-transparent text-[#667085] dark:text-[#A8B3C7] hover:bg-[#F1F5F9] dark:hover:bg-[#18243A] hover:text-[#121A2D] dark:hover:text-[#F8FAFC]',
  };

  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'h-9 px-3 text-xs',
    md: 'h-[42px] px-4 text-sm',
    lg: 'h-[46px] px-5 text-sm',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : icon}
      {children}
    </button>
  );
};

export const Card: React.FC<{
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  'data-product-id'?: string;
}> = ({ children, className = '', padding = 'md', ...rest }) => {
  const paddings = {
    none: '',
    sm: 'p-4',
    md: 'p-5',
    lg: 'p-6',
  };
  return (
    <div
      {...rest}
      className={`bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] rounded-[14px] ${paddings[padding]} ${className}`}
    >
      {children}
    </div>
  );
};

export const StatusLabel: React.FC<{
  label: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';
}> = ({ label, tone = 'neutral' }) => {
  const colors = {
    neutral: 'text-[#667085] dark:text-[#A8B3C7]',
    success: 'text-[#16A36A] dark:text-[#4ADE80]',
    warning: 'text-[#B45309] dark:text-[#FBBF24]',
    danger: 'text-[#E5484D] dark:text-[#F87171]',
    info: 'text-[#214FD8] dark:text-[#60A5FA]',
    accent: 'text-[#214FD8]',
  };
  return (
    <span className={`text-xs font-semibold whitespace-nowrap ${colors[tone]}`}>
      {label}
    </span>
  );
};

export const InputField: React.FC<
  React.InputHTMLAttributes<HTMLInputElement> & {
    label?: string;
    error?: string;
  }
> = ({ label, error, className = '', id, ...rest }) => {
  const generatedId = id || React.useId();
  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label
          htmlFor={generatedId}
          className="text-xs font-medium text-[#121A2D] dark:text-[#F8FAFC]"
        >
          {label}
        </label>
      )}
      <input
        id={generatedId}
        className={`h-11 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3.5 text-sm text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40 focus:border-[#214FD8] transition-colors ${className}`}
        {...rest}
      />
      {error && <span className="text-xs text-[#E5484D]">{error}</span>}
    </div>
  );
};

export const SelectField: React.FC<
  React.SelectHTMLAttributes<HTMLSelectElement> & {
    label?: string;
  }
> = ({ label, children, className = '', id, ...rest }) => {
  const generatedId = id || React.useId();
  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label
          htmlFor={generatedId}
          className="text-xs font-medium text-[#121A2D] dark:text-[#F8FAFC]"
        >
          {label}
        </label>
      )}
      <select
        id={generatedId}
        className={`h-11 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-sm text-[#121A2D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40 focus:border-[#214FD8] ${className}`}
        {...rest}
      >
        {children}
      </select>
    </div>
  );
};

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}> = ({ open, onClose, title, children, maxWidthClass = 'max-w-lg' }) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 min-h-[100dvh] w-full flex items-center justify-center bg-[#121A2D]/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full ${maxWidthClass} bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] rounded-[18px] shadow-xl max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden`}
      >
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#E5E7EB] dark:border-[#263247]">
          <h3 className="text-base font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#667085] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

export const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}> = ({ checked, onChange, label, description }) => (
  <label className="flex items-center justify-between gap-4 py-2 cursor-pointer select-none">
    <div>
      <div className="text-sm font-medium text-[#121A2D] dark:text-[#F8FAFC]">
        {label}
      </div>
      {description && (
        <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
          {description}
        </div>
      )}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
        checked ? 'bg-[#214FD8]' : 'bg-[#D0D5DD] dark:bg-[#334155]'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform mt-0.5 ${
          checked
            ? 'ltr:translate-x-5.5 rtl:-translate-x-5.5'
            : 'ltr:translate-x-0.5 rtl:-translate-x-0.5'
        }`}
      />
    </button>
  </label>
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center text-center py-12 px-4">
    <div className="w-12 h-12 rounded-2xl bg-[#F1F5F9] dark:bg-[#1E293B] flex items-center justify-center text-[#667085] dark:text-[#A8B3C7] mb-3">
      {icon}
    </div>
    <h4 className="text-base font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
      {title}
    </h4>
    <p className="text-sm text-[#667085] dark:text-[#A8B3C7] max-w-md mt-1 mb-4">
      {description}
    </p>
    {action}
  </div>
);

export const ResponsiveTableContainer: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div className={`w-full overflow-x-auto rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] shadow-xs ${className}`}>
    <div className="min-w-[640px] inline-block align-middle w-full">
      {children}
    </div>
  </div>
);

