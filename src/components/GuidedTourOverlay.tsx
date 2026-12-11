import React from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { Language, NavSectionId } from '../shared/types';
import { Button } from './ui/Primitives';

export interface TourStep {
  title: Record<Language, string>;
  body: Record<Language, string>;
  targetSection: NavSectionId;
}

export const SECTION_TOURS: Record<NavSectionId, TourStep[]> = {
  overview: [
    {
      targetSection: 'overview',
      title: {
        ar: 'مؤشرات الإيرادات الحقيقية',
        fr: 'Indicateurs de revenus réels',
        en: 'Verified Revenue KPIs',
      },
      body: {
        ar: 'تُحسب الإيرادات المؤكدة فقط من الطلبات المعتمدة، بينما تبقى مسودات الذكاء في الإيرادات التقديرية.',
        fr: 'Les revenus confirmés incluent uniquement les commandes approuvées par le propriétaire.',
        en: 'Confirmed revenue counts approved orders only; unapproved AI drafts remain in Estimated Revenue.',
      },
    },
    {
      targetSection: 'overview',
      title: {
        ar: 'مراجعة الطلبات السريعة',
        fr: 'Validation rapide des commandes',
        en: 'Pending Approval Queue',
      },
      body: {
        ar: 'يمكنك متابعة الطلبات الجديدة والتنبيهات من هنا والانتقال مباشرة للاعتماد.',
        fr: 'Suivez les commandes en attente et accédez directement à la validation.',
        en: 'Monitor awaiting approvals and jump directly to review order drafts.',
      },
    },
  ],
  inbox: [
    {
      targetSection: 'inbox',
      title: {
        ar: 'صندوق الرسائل الموحّد',
        fr: 'Boîte unifiée multicanal',
        en: 'Unified 3-Column Inbox',
      },
      body: {
        ar: 'تصفية محادثات إنستغرام وواتساب ومسنجر، مع إمكانية توليد رد مقترح بالذكاء أو إيقاف الذكاء يدوياً.',
        fr: 'Filtrez par canal, générez des suggestions IA ou reprenez la main manuellement.',
        en: 'Filter by channel, generate grounded AI suggestions, or pause AI to take over manually.',
      },
    },
  ],
  ai_employee: [
    {
      targetSection: 'ai_employee',
      title: {
        ar: 'تغذية الموظف الذكي بالحقائق',
        fr: 'Base de connaissances IA',
        en: 'Catalog & Knowledge Grounding',
      },
      body: {
        ar: 'يعتمد الذكاء الاصطناعي على سياسات التوصيل والأسئلة الشائعة والأسعار الحقيقية لمنع أي اختلاق.',
        fr: 'L’IA s’appuie sur vos politiques et prix réels sans jamais inventer d’informations.',
        en: 'Your AI Employee strictly cites verified store policies, FAQs, and live stock.',
      },
    },
  ],
  orders: [
    {
      targetSection: 'orders',
      title: {
        ar: 'الاعتماد البشري الإلزامي',
        fr: 'Validation humaine obligatoire',
        en: 'Manual Owner Approval',
      },
      body: {
        ar: 'لا ترسل المنصة أي طلب لشركة التوصيل تلقائياً؛ راجع ملخص الطلب واضغط اعتماد أولاً.',
        fr: 'Aucune expédition automatique : validez le résumé puis saisissez le suivi manuellement.',
        en: 'Orders are never auto-shipped. Review the summary, approve, then submit delivery manually.',
      },
    },
  ],
  products: [
    {
      targetSection: 'products',
      title: {
        ar: 'إدارة المنتجات والمخزون',
        fr: 'Catalogue et stocks',
        en: 'Product Inventory CRUD',
      },
      body: {
        ar: 'أضف منتجاتك ومقاساتها وكمياتها لتحديث إجابات الذكاء وتفعيل تنبيهات انخفاض المخزون.',
        fr: 'Ajoutez produits, prix et stocks pour alimenter l’IA et les alertes de rupture.',
        en: 'Maintain real SKUs, pricing, and stock alerts used across chat and order validation.',
      },
    },
  ],
  customers: [
    {
      targetSection: 'customers',
      title: {
        ar: 'سجل العملاء CRM',
        fr: 'CRM Clients',
        en: 'Customer CRM & Privacy',
      },
      body: {
        ar: 'تابع إنفاق كل عميل واكتشف الأرقام المكررة مع إمكانية تصدير CSV أو حذف البيانات.',
        fr: 'Consultez l’historique, détectez les doublons et exportez en CSV.',
        en: 'Track confirmed spending, catch duplicate phone numbers, and export CSVs safely.',
      },
    },
  ],
  automations: [
    {
      targetSection: 'automations',
      title: {
        ar: 'قواعد الأتمتة الآمنة',
        fr: 'Automatisations sécurisées',
        en: 'Safe Automation Rules',
      },
      body: {
        ar: 'أنشئ قواعد تبدأ بمشغّل وتنتهي بإجراء مع خيار اشتراط موافقة بشرية.',
        fr: 'Définissez déclencheurs, conditions et actions avec validation humaine.',
        en: 'Build Trigger -> Condition -> Action workflows with human confirmation gates.',
      },
    },
  ],
  analytics: [
    {
      targetSection: 'analytics',
      title: {
        ar: 'تحليلات المبيعات والتحويل',
        fr: 'Analytique des ventes',
        en: 'Sales & Conversion Analytics',
      },
      body: {
        ar: 'راقب متوسط قيمة الطلب ومعدل التحويل وأداء القنوات مع تصدير CSV.',
        fr: 'Suivez le panier moyen, le taux de conversion et exportez vos rapports.',
        en: 'Track AOV, conversion rate, and product performance with CSV exports.',
      },
    },
  ],
  integrations: [
    {
      targetSection: 'integrations',
      title: {
        ar: 'ربط قنوات Meta الرسمية',
        fr: 'API officielles Meta',
        en: 'Official Meta Integrations',
      },
      body: {
        ar: 'اربط إنستغرام وواتساب ومسنجر باستخدام Tokens رسمية واختبر الاتصال قبل التفعيل.',
        fr: 'Connectez vos canaux via jetons officiels et testez la connexion avant activation.',
        en: 'Connect official Meta tokens and verify connection health before activating.',
      },
    },
  ],
  ai_providers: [
    {
      targetSection: 'ai_providers',
      title: {
        ar: 'مزود ذكاء مخصص (اختياري متقدم)',
        fr: 'Fournisseur IA personnalisé (Avancé)',
        en: 'Custom AI Provider (Optional Advanced)',
      },
      body: {
        ar: 'للمتاجر التقنية فقط: يمكنك هنا ربط مفتاح خاص بك، بينما تعمل المنصة افتراضياً بدون أي مفتاح.',
        fr: 'Optionnel : connectez une clé personnelle ici, bien que la plateforme fonctionne sans aucune clé par défaut.',
        en: 'Optional for technical users: connect your own key here while the platform runs zero-config by default.',
      },
    },
  ],
  admin_ai_control: [
    {
      targetSection: 'admin_ai_control',
      title: {
        ar: 'مركز إدارة مزودي الذكاء للمنصة (Admin)',
        fr: 'Centre de contrôle IA (Admin)',
        en: 'Platform AI Control Center (Admin)',
      },
      body: {
        ar: 'لوحة خاصة بمديري المنصة لإدارة بيانات الاعتماد المشفرة والأولوية والحصص المجانية.',
        fr: 'Tableau réservé aux administrateurs plateforme pour gérer les fournisseurs IA gratuits.',
        en: 'Admin-only panel to manage encrypted provider credentials, priority fallback, and usage quotas.',
      },
    },
  ],
  setup_assistant: [
    {
      targetSection: 'setup_assistant',
      title: {
        ar: 'مساعد التهيئة السهلة للمبتدئين',
        fr: 'Assistant de configuration facile',
        en: 'Beginner Zero-Config Assistant',
      },
      body: {
        ar: 'تعمل خدمة الذكاء عبر المنصة تلقائياً بدون مفاتيح API، ويمكنك هنا ربط قنوات واتساب وإنستغرام ومسنجر بخطوات واضحة.',
        fr: 'L’IA est gérée automatiquement par la plateforme sans clé API ; connectez ici WhatsApp, Instagram et Messenger.',
        en: 'Platform AI runs automatically with zero API keys; use this assistant to activate AI and connect official Meta channels.',
      },
    },
  ],
  academy: [
    {
      targetSection: 'academy',
      title: {
        ar: 'الأكاديمية ووضع التدريب الآمن',
        fr: 'Académie et bac à sable',
        en: 'Interactive Academy & Sandbox',
      },
      body: {
        ar: 'تدرّب على المحادثات والطلبات في بيئة آمنة وتابع نسبة إنجاز دروسك.',
        fr: 'Pratiquez sans risque dans le bac à sable et suivez votre progression.',
        en: 'Practice in a safe sandbox and track your tour and lesson completion.',
      },
    },
  ],
  notifications: [
    {
      targetSection: 'notifications',
      title: {
        ar: 'مركز الإشعارات',
        fr: 'Centre de notifications',
        en: 'Notification Center',
      },
      body: {
        ar: 'تابع تنبيهات الطلبات الجديدة ونفاد الحصص المجانية وانخفاض المخزون.',
        fr: 'Suivez les alertes de commandes, quotas IA et stocks faibles.',
        en: 'Stay notified on pending order drafts, low stock, and AI quota alerts.',
      },
    },
  ],
  settings: [
    {
      targetSection: 'settings',
      title: {
        ar: 'الإعدادات والفريق والفوترة',
        fr: 'Paramètres, équipe & facturation',
        en: 'Settings, Team RBAC & Billing',
      },
      body: {
        ar: 'أدر صلاحيات الفريق، مناطق التوصيل، الخطط، وتصدير بيانات متجرك بالكامل.',
        fr: 'Gérez les rôles d’équipe, zones de livraison et exportations.',
        en: 'Manage team roles, delivery zones, subscription plans, and full data export.',
      },
    },
  ],
  subscriptions: [
    {
      targetSection: 'subscriptions',
      title: {
        ar: 'الاشتراكات والفوترة',
        fr: 'Abonnements & facturation',
        en: 'Subscriptions & Billing',
      },
      body: {
        ar: 'إدارة باقة المتجر الحالي ورفع إيصالات الدفع لمراجعة الإدارة وتفعيل التجديد.',
        fr: 'Gérez votre abonnement et téléchargez vos reçus de paiement.',
        en: 'Manage your active subscription plan and submit payment proofs for review.',
      },
    },
  ],
  editable_layers: [
    {
      targetSection: 'editable_layers',
      title: {
        ar: 'محرر طبقات SVG للتصميم',
        fr: 'Éditeur de calques SVG',
        en: 'SVG Layer Studio',
      },
      body: {
        ar: 'تخصيص وتعديل طبقات الأشكال والنصوص وتصدير ملفات SVG جاهزة لمتجرك.',
        fr: 'Personnalisez les calques de design SVG et exportez vos visuels.',
        en: 'Customize SVG layers, text, colors, and export designs for your store.',
      },
    },
  ],
  gemini_chat: [
    {
      targetSection: 'gemini_chat',
      title: {
        ar: 'مساعد Gemini الذكي',
        fr: 'Assistant Gemini IA',
        en: 'Gemini Chat Studio',
      },
      body: {
        ar: 'محادثات ذكية متقدمة مع نماذج Gemini لمساعدة مالك المتجر في كتابة الأوصاف والاستراتيجيات.',
        fr: 'Discussions avancées avec l’IA pour optimiser votre boutique.',
        en: 'Advanced interactive sessions with Gemini models for business copywriting and strategy.',
      },
    },
  ],
  super_admin: [
    {
      targetSection: 'super_admin',
      title: {
        ar: 'لوحة الإدارة الشاملة (Super Admin)',
        fr: 'Panneau Super Admin',
        en: 'Super Admin Control Panel',
      },
      body: {
        ar: 'تحكم كامل بالمستأجرين، خطط الاشتراك، مراجعة طلبات الدفع، وإعدادات مزودي الذكاء الاصطناعي.',
        fr: 'Contrôle complet des tenants, abonnements, paiements et IA de plateforme.',
        en: 'Full control over tenants, subscription plans, manual payment approvals, and AI providers.',
      },
    },
  ],
};

interface GuidedTourOverlayProps {
  activeSection: NavSectionId | null;
  language: Language;
  onClose: () => void;
  onCompleteTour: (section: NavSectionId) => void;
}

export const GuidedTourOverlay: React.FC<GuidedTourOverlayProps> = ({
  activeSection,
  language,
  onClose,
  onCompleteTour,
}) => {
  const [stepIdx, setStepIdx] = React.useState(0);

  React.useEffect(() => {
    setStepIdx(0);
  }, [activeSection]);

  if (!activeSection) return null;
  const steps = SECTION_TOURS[activeSection] || SECTION_TOURS.overview;
  const current = steps[stepIdx] || steps[0];
  const isLast = stepIdx >= steps.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#101828]/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Guided Tour"
    >
      <div className="w-full max-w-md bg-white dark:bg-[#111C2E] border-2 border-[#FF7A36] rounded-[18px] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <span className="font-mono-num text-xs font-bold text-[#FF7A36]">
            {language === 'ar'
              ? `الخطوة ${stepIdx + 1} من ${steps.length}`
              : `Step ${stepIdx + 1} of ${steps.length}`}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tour"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#667085] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="h-1.5 w-full rounded-full bg-[#F1F5F9] dark:bg-[#0B1220] overflow-hidden">
          <div
            className="h-full bg-[#FF7A36] transition-all"
            style={{ width: `${Math.round(((stepIdx + 1) / steps.length) * 100)}%` }}
          />
        </div>

        <div>
          <h3 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
            {current.title[language]}
          </h3>
          <p className="text-sm text-[#667085] dark:text-[#A8B3C7] mt-1.5 leading-relaxed">
            {current.body[language]}
          </p>
        </div>

        <div className="flex items-center justify-between pt-2">
          <Button size="sm" variant="ghost" onClick={onClose}>
            {language === 'ar' ? 'تخطي' : language === 'fr' ? 'Passer' : 'Skip'}
          </Button>
          <div className="flex items-center gap-2">
            {stepIdx > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setStepIdx(stepIdx - 1)}
                icon={language === 'ar' ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
              >
                {language === 'ar' ? 'السابق' : 'Previous'}
              </Button>
            )}
            {!isLast ? (
              <Button size="sm" variant="primary" onClick={() => setStepIdx(stepIdx + 1)}>
                {language === 'ar' ? 'التالي' : 'Next'}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  onCompleteTour(activeSection);
                  onClose();
                }}
              >
                {language === 'ar' ? 'إنهاء الجولة' : 'Finish'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
