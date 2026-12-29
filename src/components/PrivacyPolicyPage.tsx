import React from 'react';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import type { Language } from '../shared/types';

const COPY: Record<Language, { title: string; subtitle: string; open: string; terms: string; deletion: string }> = {
  ar: {
    title: 'سياسة الخصوصية',
    subtitle: 'كيف نجمع بياناتك ونستخدمها ونحميها في OrderPilot AI.',
    open: 'فتح الصفحة في نافذة جديدة',
    terms: 'شروط الاستخدام',
    deletion: 'حذف البيانات',
  },
  fr: {
    title: 'Politique de confidentialité',
    subtitle: 'Comment nous collectons, utilisons et protégeons vos données sur OrderPilot AI.',
    open: 'Ouvrir dans un nouvel onglet',
    terms: 'Conditions d’utilisation',
    deletion: 'Suppression des données',
  },
  en: {
    title: 'Privacy Policy',
    subtitle: 'How we collect, use, and protect your data on OrderPilot AI.',
    open: 'Open in a new tab',
    terms: 'Terms of Use',
    deletion: 'Data Deletion',
  },
};

export const PrivacyPolicyPage: React.FC<{ language: Language }> = ({ language }) => {
  const copy = COPY[language] || COPY.en;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#EEF3FF] dark:bg-[#214FD8]/15 flex items-center justify-center text-[#214FD8] shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#121A2D] dark:text-[#F8FAFC]">
              {copy.title}
            </h1>
            <p className="text-xs sm:text-sm text-[#667085] dark:text-[#A8B3C7] mt-0.5">
              {copy.subtitle}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {([
            ['/privacy', copy.title],
            ['/terms', copy.terms],
            ['/data-deletion', copy.deletion],
          ] as const).map(([href, label]) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#263247] text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {label}
            </a>
          ))}
        </div>
      </div>

      <div className="rounded-2xl overflow-hidden border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E]">
        <iframe
          src="/privacy-policy.html"
          title={copy.title}
          className="w-full h-[70vh] min-h-[520px] border-0 bg-white"
        />
      </div>
    </div>
  );
};
