import React from 'react';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import type { Language } from '../shared/types';

const COPY: Record<Language, { title: string; subtitle: string; open: string }> = {
  ar: {
    title: 'سياسة الخصوصية',
    subtitle: 'كيف نجمع بياناتك ونستخدمها ونحميها في Polit.',
    open: 'فتح الصفحة في نافذة جديدة',
  },
  fr: {
    title: 'Politique de confidentialité',
    subtitle: 'Comment nous collectons, utilisons et protégeons vos données sur Polit.',
    open: 'Ouvrir dans un nouvel onglet',
  },
  en: {
    title: 'Privacy Policy',
    subtitle: 'How we collect, use, and protect your data on Polit.',
    open: 'Open in a new tab',
  },
};

export const PrivacyPolicyPage: React.FC<{ language: Language }> = ({ language }) => {
  const copy = COPY[language] || COPY.en;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#F5F3FF] dark:bg-[#7C3AED]/15 flex items-center justify-center text-[#7C3AED] shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#172033] dark:text-[#F8FAFC]">
              {copy.title}
            </h1>
            <p className="text-xs sm:text-sm text-[#667085] dark:text-[#A8B3C7] mt-0.5">
              {copy.subtitle}
            </p>
          </div>
        </div>
        <a
          href="/privacy-policy.html"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#263247] text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          {copy.open}
        </a>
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
