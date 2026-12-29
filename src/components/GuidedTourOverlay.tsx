import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { Language, NavSectionId } from '../shared/types';
import { Button } from './ui/Primitives';

export interface TourStep {
  title: Record<Language, string>;
  body: Record<Language, string>;
  targetSection: NavSectionId;
  targetSelector?: string;
}

export const SECTION_TOURS: Record<NavSectionId, TourStep[]> = {
  overview: [
    {
      targetSection: 'overview',
      targetSelector: '[data-tour-id="overview-kpis"]',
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
      targetSelector: '[data-tour-id="nav-inbox"]',
      title: {
        ar: 'مراجعة المحادثات والطلبات السريعة',
        fr: 'Navigation rapide vers les messages',
        en: 'Quick Workspace Navigation',
      },
      body: {
        ar: 'انتقل من هنا إلى صندوق الرسائل الموحّد أو قائمة الطلبات لاعتماد أي طلب جديد بسرعة.',
        fr: 'Accédez rapidement à la boîte de réception unifiée ou aux commandes à valider.',
        en: 'Jump directly to your Unified Inbox or Orders approval queue from the main navigation.',
      },
    },
  ],
  inbox: [
    {
      targetSection: 'inbox',
      targetSelector: '[data-tour-id="inbox-workspace"]',
      title: {
        ar: 'صندوق الرسائل الموحّد مع الدارجة والصوت',
        fr: 'Boîte unifiée, Darija & Saisie Vocale',
        en: 'Unified Inbox with Darija & Voice',
      },
      body: {
        ar: 'تصفية المحادثات، اكتشاف لهجة العميل تلقائياً، التوليد السريع للرد، والإدخال الصوتي والنطق.',
        fr: 'Filtrez les discussions, détectez le dialecte et utilisez l’IA vocale en streaming.',
        en: 'Detect customer dialects automatically, stream AI reply suggestions, and use voice dictation or audio playback.',
      },
    },
  ],
  ai_employee: [
    {
      targetSection: 'ai_employee',
      targetSelector: '[data-tour-id="ai-employee-panel"]',
      title: {
        ar: 'تغذية الموظف الذكي بالحقائق',
        fr: 'Base de connaissances IA',
        en: 'Catalog & Knowledge Grounding',
      },
      body: {
        ar: 'يعتمد الذكاء الاصطناعي على سياسات التوصيل والأسئلة الشائعة والأسعار الحقيقية مع فهم الدارجة الجزائرية.',
        fr: 'L’IA s’appuie sur vos politiques, prix réels et compréhension Darija sans jamais inventer.',
        en: 'Your AI Employee strictly cites verified store policies, FAQs, and live stock while supporting Algerian Darija.',
      },
    },
  ],
  order_drafts: [
    {
      targetSection: 'order_drafts',
      targetSelector: '[data-tour-id="order-drafts-list"]',
      title: {
        ar: 'مسودات الطلبات',
        fr: 'Brouillons de commandes',
        en: 'Order Drafts',
      },
      body: {
        ar: 'راجع المسودات القادمة من المحادثات، عدّل النواقص، ثم أكد الطلب لينتقل إلى الطلبات ويُخصم المخزون مرة واحدة.',
        fr: 'Vérifiez les brouillons issus des conversations, corrigez les champs manquants, puis confirmez : la commande passe dans Commandes et le stock est déduit une seule fois.',
        en: 'Review drafts from conversations, fix missing fields, then confirm: the order moves to Orders and stock is reduced once.',
      },
    },
  ],
  orders: [
    {
      targetSection: 'orders',
      targetSelector: '[data-tour-id="orders-queue"]',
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
      targetSelector: '[data-tour-id="products-table"]',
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
      targetSelector: '[data-tour-id="customers-list"]',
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
        ar: 'راقب الإيرادات المؤكدة مقابل التقديرية ومتوسط قيمة الطلب حسب الفترة الزمنية.',
        fr: 'Suivez les revenus confirmés vs estimés, le panier moyen et exportez vos rapports.',
        en: 'Track confirmed vs. estimated revenue, AOV, and performance by date range.',
      },
    },
  ],
  integrations: [
    {
      targetSection: 'integrations',
      title: {
        ar: 'ربط فيسبوك مسنجر الرسمي',
        fr: 'Intégration officielle Messenger',
        en: 'Official Meta Messenger Connection',
      },
      body: {
        ar: 'اربط صفحتك وحساب إنستغرام ورقم واتساب عبر Meta OAuth الرسمي، ثم اختبر الاتصال وراجع حالة Webhook.',
        fr: 'Connectez votre Page, votre compte Instagram et votre numéro WhatsApp via Meta OAuth, puis testez la connexion.',
        en: 'Connect your Page, Instagram account, and WhatsApp number through official Meta OAuth, then test each connection.',
      },
    },
  ],
  ai_providers: [],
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
        ar: 'تعمل خدمة الذكاء عبر المنصة تلقائياً بدون مفاتيح API، ويمكنك هنا ربط صفحة فيسبوك مسنجر بخطوات واضحة.',
        fr: 'L’IA est gérée automatiquement par la plateforme sans clé API ; connectez ici votre Page Messenger.',
        en: 'Platform AI runs automatically with zero API keys; use this assistant to activate AI and connect Messenger.',
      },
    },
  ],
  academy: [
    {
      targetSection: 'academy',
      title: {
        ar: 'الأكاديمية والتدريب المباشر',
        fr: 'Académie et formation',
        en: 'Interactive Academy & Training',
      },
      body: {
        ar: 'أكمل الدروس الـ 10 والجولات التفاعلية وتابع نسبة تقدمك المحفوظة لحساب متجرك.',
        fr: 'Complétez les 10 leçons et visites guidées enregistrées pour votre boutique.',
        en: 'Complete all 10 platform lessons and guided tours with persistent store progress.',
      },
    },
  ],
  support: [
    {
      targetSection: 'support',
      targetSelector: '[data-tour-id="nav-support"]',
      title: {
        ar: 'الدعم الفني المباشر',
        fr: 'Support direct',
        en: 'Direct Support Messaging',
      },
      body: {
        ar: 'تواصل مباشرة مع فريق المنصة حول تفعيل الحساب أو إيصالات الدفع أو ربط مسنجر.',
        fr: 'Contactez directement l’équipe support au sujet de votre activation ou paiement.',
        en: 'Message platform support directly about activation, payment verification, or Messenger setup.',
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
        ar: 'إدارة باقة المتجر الحالي ورفع إيصالات الدفع للمراجعة والتفعيل خلال 24–48 ساعة.',
        fr: 'Gérez votre abonnement et envoyez vos justificatifs pour activation sous 24–48h.',
        en: 'Manage your subscription plan and submit payment proofs for 24–48h verification.',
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
        ar: 'محادثات ذكية متقدمة مع البث السريع والإدخال الصوتي لمساعدة مالك المتجر.',
        fr: 'Discussions avancées en streaming et saisie vocale pour votre boutique.',
        en: 'Interactive sessions with live streaming and voice support for store copywriting and strategy.',
      },
    },
  ],
  privacy_policy: [],
  super_admin: [
    {
      targetSection: 'super_admin',
      title: {
        ar: 'لوحة الإدارة الشاملة (Super Admin)',
        fr: 'Panneau Super Admin',
        en: 'Super Admin Control Panel',
      },
      body: {
        ar: 'تحكم كامل بالمستأجرين، طلبات الدفع، تعليمات التحويل، وتذاكر الدعم ومراقبة أداء الذكاء.',
        fr: 'Contrôle complet des tenants, paiements, instructions CCP/RIP et support.',
        en: 'Full control over tenants, payment reviews, transfer coordinates, support tickets, and AI latency.',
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

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const GuidedTourOverlay: React.FC<GuidedTourOverlayProps> = ({
  activeSection,
  language,
  onClose,
  onCompleteTour,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(null);

  useEffect(() => {
    setStepIdx(0);
  }, [activeSection]);

  const steps = activeSection ? SECTION_TOURS[activeSection] || SECTION_TOURS.overview : [];
  const current = steps[stepIdx] || steps[0];

  useEffect(() => {
    if (!activeSection || !current?.targetSelector) {
      setSpotlightRect(null);
      return;
    }

    const updateRect = () => {
      const el = document.querySelector(current.targetSelector!) as HTMLElement | null;
      if (!el) {
        setSpotlightRect(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        setSpotlightRect(null);
        return;
      }
      setSpotlightRect({
        top: Math.max(8, rect.top - 6),
        left: Math.max(8, rect.left - 6),
        width: Math.min(window.innerWidth - 16, rect.width + 12),
        height: Math.min(window.innerHeight - 16, rect.height + 12),
      });
    };

    const el = document.querySelector(current.targetSelector) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = window.setTimeout(updateRect, 140);
    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', updateRect, true);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', updateRect, true);
    };
  }, [activeSection, current]);

  if (!activeSection || !current) return null;
  const isLast = stepIdx >= steps.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 min-h-[100dvh] w-full bg-[#121A2D]/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Guided Tour"
    >
      {spotlightRect && (
        <div
          aria-hidden="true"
          className="fixed pointer-events-none rounded-2xl border-2 border-[#214FD8] shadow-[0_0_0_9999px_rgba(16,24,40,0.35)] transition-all duration-200"
          style={{
            top: `${spotlightRect.top}px`,
            left: `${spotlightRect.left}px`,
            width: `${spotlightRect.width}px`,
            height: `${spotlightRect.height}px`,
          }}
        />
      )}

      <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#111C2E] border-2 border-[#214FD8] rounded-[18px] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <span className="font-mono-num text-xs font-bold text-[#214FD8]">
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
            className="h-full bg-[#214FD8] transition-all"
            style={{ width: `${Math.round(((stepIdx + 1) / steps.length) * 100)}%` }}
          />
        </div>

        <div>
          <h3 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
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
                icon={
                  language === 'ar' ? (
                    <ChevronRight className="w-4 h-4" />
                  ) : (
                    <ChevronLeft className="w-4 h-4" />
                  )
                }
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
