import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Compass,
  HelpCircle,
  LifeBuoy,
  PlayCircle,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Language, NavSectionId } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getTranslations } from '../shared/i18n';
import { Button, Modal, ToggleSwitch } from './ui/Primitives';

interface HelpCenterModalProps {
  open: boolean;
  onClose: () => void;
  workspace: WorkspaceState;
  language: Language;
  activeSection: NavSectionId;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onNavigate: (section: NavSectionId) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface HelpArticle {
  id: string;
  title: Record<Language, string>;
  body: Record<Language, string>;
  targetSection: NavSectionId;
}

const PLATFORM_HELP_FAQS: HelpArticle[] = [
  {
    id: 'faq_autopilot',
    title: {
      ar: 'كيف أجهز متجري تلقائياً خلال دقيقة؟',
      fr: 'Comment configurer ma boutique automatiquement ?',
      en: 'How do I set up my store automatically?',
    },
    body: {
      ar: 'من الرئيسية، اضغط على "إعداد متجري تلقائياً" في بطاقة SMART AUTO-PILOT وسيقوم النظام بضبط اللغة والعملة وقواعد الطلبات والذكاء الاصطناعي بأمان دون اختلاق أسعار أو منتجات.',
      fr: 'Depuis l’accueil, cliquez sur « Configurer ma boutique automatiquement » pour appliquer des paramètres sûrs.',
      en: 'Click "Set Up My Store Automatically" on Overview to apply safe defaults, workflows, and AI behavior without inventing products or prices.',
    },
    targetSection: 'overview',
  },
  {
    id: 'faq_free_ai',
    title: {
      ar: 'كيف أفعّل الموظف الذكي بدون مفاتيح API؟',
      fr: 'Comment activer mon employé IA sans clé API ?',
      en: 'How do I activate my AI Employee without API keys?',
    },
    body: {
      ar: 'افتح صفحة "الموظف الذكي" واضغط "تفعيل موظفي الذكي". يتحقق النظام تلقائياً من الخدمة على الخادم ويجري اختبارات حقيقية ثم يسألك قبل تفعيل الردود التلقائية.',
      fr: 'Ouvrez « Employé IA » et cliquez sur « Activer mon employé IA ». Aucune clé API n’est nécessaire.',
      en: 'Open AI Employee and click "ACTIVATE MY AI EMPLOYEE". OrderPilot manages AI providers automatically on the server with zero API keys required.',
    },
    targetSection: 'ai_employee',
  },
  {
    id: 'faq_products_import',
    title: {
      ar: 'كيف أستورد منتجاتي من ملف CSV أو جدول؟',
      fr: 'Comment importer mes produits depuis un CSV ?',
      en: 'How do I import products from a CSV or spreadsheet?',
    },
    body: {
      ar: 'من صفحة المنتجات اضغط "استيراد تلقائي (CSV)"، حمّل القالب أو الصق جدولك، راجع ربط الأعمدة والتحقق من الأسعار الناقصة ثم اعتمد الحفظ.',
      fr: 'Dans Produits, cliquez sur « Import auto CSV », mappez les colonnes et confirmez.',
      en: 'Open Products -> Auto Import (CSV), upload or paste your sheet, verify columns and missing-price warnings, and confirm.',
    },
    targetSection: 'products',
  },
  {
    id: 'faq_orders_safety',
    title: {
      ar: 'هل يرسل الموظف الذكي الطلبات لشركة التوصيل تلقائياً؟',
      fr: 'L’IA envoie-t-elle les commandes automatiquement à la livraison ?',
      en: 'Does the AI submit orders to delivery automatically?',
    },
    body: {
      ar: 'لا أبداً. يقوم الذكاء الاصطناعي فقط بإنشاء مسودة "جاهزة للاعتماد"، ويبقى الاعتماد والإرسال للتوصيل بيد المالك فقط.',
      fr: 'Jamais. L’IA crée uniquement un brouillon ; le propriétaire garde le contrôle total.',
      en: 'Never. The AI only creates a draft marked Ready for Approval. Only you can edit, approve, or submit to delivery.',
    },
    targetSection: 'orders',
  },
];

export const HelpCenterModal: React.FC<HelpCenterModalProps> = ({
  open,
  onClose,
  workspace,
  language,
  activeSection,
  onUpdateWorkspace,
  onNavigate,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'faqs' | 'tours' | 'videos' | 'support'>('faqs');

  const q = query.trim().toLowerCase();

  const filteredFaqs = useMemo(() => {
    const storeFaqs: HelpArticle[] = workspace.knowledge.faqs.map((f) => ({
      id: f.id,
      title: { ar: f.question, fr: f.question, en: f.question },
      body: { ar: f.answer, fr: f.answer, en: f.answer },
      targetSection: 'ai_employee',
    }));
    const combined = [...PLATFORM_HELP_FAQS, ...storeFaqs];
    if (!q) return combined;
    return combined.filter(
      (item) =>
        item.title[language].toLowerCase().includes(q) ||
        item.body[language].toLowerCase().includes(q)
    );
  }, [workspace.knowledge.faqs, q, language]);

  const filteredLessons = useMemo(() => {
    if (!q) return workspace.videoLessons;
    return workspace.videoLessons.filter(
      (v) =>
        v.title[language].toLowerCase().includes(q) ||
        v.summary[language].toLowerCase().includes(q)
    );
  }, [workspace.videoLessons, q, language]);

  const tourSections: NavSectionId[] = [
    'overview',
    'setup_assistant',
    'inbox',
    'ai_employee',
    'orders',
    'products',
    'settings',
  ];

  const tipsDismissed = (workspace.academyProgress.dismissedAutoTips || []).includes('all');

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      title={
        language === 'ar'
          ? 'مركز المساعدة التفاعلي والإرشاد'
          : language === 'fr'
          ? 'Centre d’aide interactif'
          : 'Interactive Help Center'
      }
    >
      <div className="space-y-4">
        {/* Quick "Show me how" + Search */}
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between p-3.5 rounded-xl bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/10 border border-[#FF7A36]/30">
          <div className="text-xs text-[#172033] dark:text-[#F8FAFC]">
            <div className="font-bold">
              {language === 'ar'
                ? 'هل تحتاج شرحاً فورياً للشاشة الحالية؟'
                : language === 'fr'
                ? 'Besoin d’un guide sur cette page ?'
                : 'Need an instant walkthrough of your current screen?'}
            </div>
            <div className="text-[#667085] dark:text-[#A8B3C7] mt-0.5">
              {t.nav[activeSection]}
            </div>
          </div>
          <Button
            size="sm"
            variant="primary"
            icon={<Compass className="w-4 h-4" />}
            onClick={() => {
              onClose();
              onStartTour(activeSection);
            }}
          >
            {t.common.showMeHow}
          </Button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-[#98A2B3] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              language === 'ar'
                ? 'ابحث في الأسئلة الشائعة، الدروس، والجولات...'
                : 'Search help articles, tours, and video tutorials...'
            }
            className="w-full h-10 ps-10 pe-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-sm"
          />
        </div>

        {/* Subtabs */}
        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
          {(
            [
              { id: 'faqs', label: language === 'ar' ? 'الأسئلة الشائعة' : 'FAQs', icon: <HelpCircle className="w-3.5 h-3.5" /> },
              { id: 'tours', label: language === 'ar' ? 'جولات تفاعلية' : 'Guided Tours', icon: <Compass className="w-3.5 h-3.5" /> },
              { id: 'videos', label: language === 'ar' ? 'شروحات فيديو' : 'Video Tutorials', icon: <PlayCircle className="w-3.5 h-3.5" /> },
              { id: 'support', label: language === 'ar' ? 'الدعم والتفضيلات' : 'Support & Tips', icon: <LifeBuoy className="w-3.5 h-3.5" /> },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === item.id
                  ? 'bg-[#101828] text-white dark:bg-[#FF7A36]'
                  : 'text-[#667085] dark:text-[#A8B3C7]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {tab === 'faqs' && (
          <div className="space-y-2.5 max-h-[340px] overflow-y-auto pe-1">
            {filteredFaqs.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#667085]">{t.common.empty}</div>
            ) : (
              filteredFaqs.map((faq) => (
                <div
                  key={faq.id}
                  className="p-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {faq.title[language]}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate(faq.targetSection);
                      }}
                      className="text-[11px] font-semibold text-[#FF7A36] hover:underline shrink-0 cursor-pointer"
                    >
                      {language === 'ar' ? 'افتح القسم' : 'Open'}
                    </button>
                  </div>
                  <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                    {faq.body[language]}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'tours' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto">
            {tourSections.map((sec) => {
              const completed = workspace.academyProgress.completedTours.includes(sec);
              return (
                <div
                  key={sec}
                  className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {t.nav[sec]}
                    </div>
                    <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                      {completed
                        ? language === 'ar'
                          ? 'مكتمل ✓'
                          : 'Completed ✓'
                        : language === 'ar'
                        ? 'جولة تفاعلية سريعة'
                        : 'Interactive walkthrough'}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onClose();
                      onNavigate(sec);
                      onStartTour(sec);
                    }}
                  >
                    {language === 'ar' ? 'ابدأ' : 'Launch'}
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'videos' && (
          <div className="space-y-2.5 max-h-[340px] overflow-y-auto">
            {filteredLessons.map((lesson) => {
              const watched = workspace.academyProgress.completedLessons.includes(lesson.id);
              return (
                <div
                  key={lesson.id}
                  className="p-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                      <BookOpen className="w-3.5 h-3.5 text-[#FF7A36] shrink-0" />
                      <span className="truncate">{lesson.title[language]}</span>
                    </div>
                    <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-1">
                      {lesson.summary[language]} ·{' '}
                      <span className="font-mono-num">{lesson.duration}</span>
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={watched ? 'secondary' : 'outline'}
                    onClick={() => {
                      onClose();
                      onNavigate('academy');
                    }}
                  >
                    {language === 'ar' ? 'فتح الدرس' : 'Open Lesson'}
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'support' && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-2">
              <div className="font-bold text-sm text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'تفضيلات الإرشاد والبدء السريع' : 'Tutorial & Tip Preferences'}
              </div>
              <ToggleSwitch
                checked={!tipsDismissed}
                onChange={(showTips) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    academyProgress: {
                      ...prev.academyProgress,
                      dismissedAutoTips: showTips ? [] : ['all'],
                    },
                  }))
                }
                label={
                  language === 'ar'
                    ? 'إظهار النصائح التفاعلية وقائمة البدء للمبتدئين'
                    : 'Show beginner tips and interactive setup guidance'
                }
              />
              <div className="pt-2 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  icon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={() => {
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      academyProgress: {
                        ...prev.academyProgress,
                        completedTours: [],
                        dismissedAutoTips: [],
                      },
                    }));
                    onToast(
                      language === 'ar'
                        ? 'تمت إعادة ضبط جميع الجولات والنصائح.'
                        : 'All guided tours and tips reset.',
                      'info'
                    );
                  }}
                >
                  {language === 'ar' ? 'إعادة ضبط الجولات التفاعلية' : 'Reset Guided Tours'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Sparkles className="w-3.5 h-3.5 text-[#FF7A36]" />}
                  onClick={() => {
                    onClose();
                    onNavigate('setup_assistant');
                  }}
                >
                  {t.nav.setup_assistant}
                </Button>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2">
              <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'التواصل مع الدعم الفني' : 'Direct Support Messaging'}
              </div>
              <p className="text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'راسل فريق دعم المنصة مباشرة من داخل التطبيق لمتابعة الدفع أو ربط القنوات.'
                  : 'Message the platform support team directly inside the app for activation or channel help.'}
              </p>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  onClose();
                  onNavigate('support');
                }}
              >
                {language === 'ar' ? 'فتح مراسلة الدعم' : 'Open Support Chat'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
