import React, { useState } from 'react';
import {
  Check,
  Copy,
  Database,
  ExternalLink,
  Key,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import type { Language } from '../shared/types';
import { Button, Modal } from './ui/Primitives';

interface SupabaseSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
}

export const SupabaseSetupModal: React.FC<SupabaseSetupModalProps> = ({
  isOpen,
  onClose,
  language,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const envSample = `# Supabase Project Connection
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_ANON_KEY=eyJhbGciOi...
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOi...
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOi...`;

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={
        language === 'ar'
          ? 'دليل إعداد وربط منصة Supabase'
          : language === 'fr'
          ? 'Guide de Configuration Supabase'
          : 'Supabase Integration Setup Guide'
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-5 text-sm">
        <div className="p-4 rounded-xl bg-[#00C48C]/10 border border-[#00C48C]/30 flex items-start gap-3">
          <Database className="w-5 h-5 text-[#00C48C] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h4 className="font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar'
                ? 'البنية السحابية وقاعدة بيانات PostgreSQL'
                : language === 'fr'
                ? 'Infrastructure Supabase PostgreSQL & Auth'
                : 'Supabase PostgreSQL & Auth Infrastructure'}
            </h4>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
              {language === 'ar'
                ? 'يعتمد OrderPilot AI على Supabase للمصادقة الآمنة، وتعدد المستأجرين مع سياسات الأمان على مستوى الصف (RLS)، والتخزين المستمر للطلبات والمحادثات.'
                : language === 'fr'
                ? 'OrderPilot AI s’appuie sur Supabase pour l’authentification sécurisée, la séparation multi-tenant (RLS) et la persistance des commandes et conversations.'
                : 'OrderPilot AI uses Supabase for secure authentication, Row Level Security (RLS) multi-tenancy, and permanent persistence of stores, products, orders, and chats.'}
            </p>
          </div>
        </div>

        {/* Steps List */}
        <div className="space-y-3">
          <h5 className="font-semibold text-xs tracking-wider uppercase text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'خطوات الربط السريع:' : 'Step-by-Step Connection:'}
          </h5>

          <div className="space-y-2.5">
            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F9FAFB] dark:bg-[#0B1220]/60 flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#FF7A36] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                1
              </span>
              <div className="flex-1">
                <div className="font-semibold text-xs text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'افتح لوحة تحكم Supabase وأنشئ مشروعك'
                    : 'Open Supabase Dashboard and create a project'}
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                  {language === 'ar'
                    ? 'سجّل الدخول إلى supabase.com/dashboard وأنشئ مشروعاً مجانياً جديداً.'
                    : 'Log in to supabase.com/dashboard and create a new project.'}
                </p>
                <a
                  href="https://supabase.com/dashboard"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-[#FF7A36] hover:underline font-semibold mt-1.5"
                >
                  <span>supabase.com/dashboard</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F9FAFB] dark:bg-[#0B1220]/60 flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#FF7A36] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                2
              </span>
              <div className="flex-1">
                <div className="font-semibold text-xs text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'انسخ مفاتيح الـ API من إعدادات المشروع' : 'Copy API keys from Project Settings'}
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                  {language === 'ar'
                    ? 'انتقل إلى Project Settings > API وانسخ Project URL ومفتاح anon ومفتاح service_role.'
                    : 'Navigate to Project Settings > API and copy Project URL, anon public key, and service_role secret.'}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F9FAFB] dark:bg-[#0B1220]/60 flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#FF7A36] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                3
              </span>
              <div className="flex-1">
                <div className="font-semibold text-xs text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'ضع المتغيرات في ملف .env' : 'Add variables to your .env file'}
                </div>
                <div className="relative mt-2">
                  <pre className="p-3 rounded-lg bg-[#0F172A] text-emerald-400 font-mono text-[11px] overflow-x-auto leading-relaxed">
                    {envSample}
                  </pre>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(envSample, 'env')}
                    className="absolute top-2 right-2 px-2 py-1 rounded bg-[#1E293B] hover:bg-[#334155] text-white text-[10px] flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    {copiedKey === 'env' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'env' ? 'تم النسخ' : 'نسخ'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F9FAFB] dark:bg-[#0B1220]/60 flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#FF7A36] text-white flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                4
              </span>
              <div className="flex-1">
                <div className="font-semibold text-xs text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'نفّذ مخطط قاعدة البيانات (SQL Schema) في محرر Supabase'
                    : 'Execute Database SQL Schema in Supabase Editor'}
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                  {language === 'ar'
                    ? 'الملف جاهز في مشروعك: supabase/schema.sql. انسخه وألصقه في SQL Editor واضغط Run لإنشاء الجداول وسياسات الأمان RLS.'
                    : 'The schema is pre-built at supabase/schema.sql. Paste it into Supabase SQL Editor and click Run to create tables and RLS policies.'}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button variant="primary" onClick={onClose}>
            {language === 'ar' ? 'فهمت، إغلاق' : 'Got it, Close'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
