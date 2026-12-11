import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Home,
  Shirt,
  Sparkles,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import type { Currency, Language } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { applySmartAutoPilot, buildCategoryPreset, type StoreCategoryId } from '../shared/autopilot';
import { getTranslations } from '../shared/i18n';
import { Button, Card, InputField } from './ui/Primitives';

interface OnboardingWizardProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onChangeLanguage: (lang: Language) => void;
  onComplete: () => void;
  onExitLater?: () => void;
}

const CATEGORY_OPTIONS: {
  id: StoreCategoryId;
  icon: React.ReactNode;
  label: Record<Language, string>;
  example: Record<Language, string>;
}[] = [
  {
    id: 'Clothing & Accessories',
    icon: <Shirt className="w-5 h-5" />,
    label: { ar: 'ملابس وإكسسوارات', fr: 'Mode & Accessoires', en: 'Clothing & Accessories' },
    example: { ar: 'سترات، أحذية، حقائب...', fr: 'Vestes, chaussures...', en: 'Jackets, shoes, bags...' },
  },
  {
    id: 'Electronics',
    icon: <Cpu className="w-5 h-5" />,
    label: { ar: 'إلكترونيات وهواتف', fr: 'Électronique & Tech', en: 'Electronics' },
    example: { ar: 'ساعات ذكية، سماعات...', fr: 'Montres, audio...', en: 'Smartwatches, audio...' },
  },
  {
    id: 'Cosmetics & Fragrance',
    icon: <Sparkles className="w-5 h-5" />,
    label: { ar: 'تجميل وعطور', fr: 'Beauté & Parfums', en: 'Cosmetics & Fragrance' },
    example: { ar: 'عطور، عناية بالبشرة...', fr: 'Parfums, soins...', en: 'Perfumes, skincare...' },
  },
  {
    id: 'Food & Bakery',
    icon: <UtensilsCrossed className="w-5 h-5" />,
    label: { ar: 'مأكولات وحلويات', fr: 'Restauration & Pâtisserie', en: 'Food & Bakery' },
    example: { ar: 'وجبات، حلويات، طلبات يومية...', fr: 'Plats, gâteaux...', en: 'Meals, bakery, daily...' },
  },
  {
    id: 'Home & Decor',
    icon: <Home className="w-5 h-5" />,
    label: { ar: 'منزل وديكور', fr: 'Maison & Déco', en: 'Home & Decor' },
    example: { ar: 'إضاءة، مطبخ، أثاث...', fr: 'Déco, cuisine...', en: 'Lighting, kitchen...' },
  },
];

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onChangeLanguage,
  onComplete,
  onExitLater,
}) => {
  const t = getTranslations(language);
  const [step, setStep] = useState<1 | 2>(workspace.business.onboardingStep >= 2 ? 2 : 1);

  const offersDelivery = workspace.business.offersDelivery ?? true;
  const preset = useMemo(
    () => buildCategoryPreset(workspace.business.category, language),
    [workspace.business.category, language]
  );

  const goStep = (next: 1 | 2) => {
    setStep(next);
    onUpdateWorkspace((prev) => ({
      ...prev,
      business: {
        ...prev.business,
        onboardingStep: next,
        updatedAt: new Date().toISOString(),
      },
    }));
  };

  const handleFinishWithAutoPilot = () => {
    onUpdateWorkspace((prev) => {
      const { workspace: configured } = applySmartAutoPilot(prev, language);
      return {
        ...configured,
        business: {
          ...configured.business,
          onboardingCompleted: true,
          onboardingStep: 2,
          uiMode: configured.business.uiMode || 'simple',
        },
      };
    });
    onComplete();
  };

  const titles = {
    ar: {
      heading: 'لنجهّز متجرك في دقيقة.',
      subheading: 'أجب على 5 أسئلة بسيطة فقط — وسيهيئ النظام باقي الإعدادات تلقائياً بأمان.',
      step1: 'الخطوة 1 من 2 · المعلومات الأساسية',
      step2: 'الخطوة 2 من 2 · معاينة الإعداد المقترح لمتجرك',
      q1: '1. ما اسم متجرك؟',
      q1Placeholder: 'مثال: متجر النخبة للأزياء',
      q2: '2. ماذا تبيع؟',
      q3: '3. ما اللغة التي يستخدمها عملاؤك؟',
      q4: '4. ما العملة التي تستخدمها؟',
      q5: '5. هل توفر خدمة التوصيل؟',
      deliveryYes: 'نعم، نوفر التوصيل',
      deliveryNo: 'لا، استلام من المتجر فقط',
      autoNote: 'يتم حفظ تقدمك تلقائياً. يمكنك الخروج والمتابعة في أي وقت.',
      previewTitle: 'الإعداد التلقائي المقترح لنشاطك',
      previewSafety: 'ملاحظة: لا نُنشئ أي أسعار أو مخزون أو رسوم توصيل وهمية — ستضيف منتجاتك الحقيقية لاحقاً.',
      suggestedCats: 'فئات المنتجات المقترحة:',
      suggestedVariants: 'الخيارات والمواصفات المفعّلة:',
      suggestedFaqs: 'قوالب الأسئلة الشائعة القابلة للتعديل:',
      finishBtn: 'تجهيز المتجر تلقائياً والبدء',
      continueLater: 'حفظ والمتابعة لاحقاً',
    },
    fr: {
      heading: 'Préparons votre boutique.',
      subheading: 'Répondez à 5 questions simples — nous configurons le reste automatiquement.',
      step1: 'Étape 1 sur 2 · Essentiels',
      step2: 'Étape 2 sur 2 · Aperçu automatique',
      q1: '1. Quel est le nom de votre boutique ?',
      q1Placeholder: 'Ex: Boutique Atlas',
      q2: '2. Que vendez-vous ?',
      q3: '3. Quelle langue utilisent vos clients ?',
      q4: '4. Quelle devise utilisez-vous ?',
      q5: '5. Proposez-vous la livraison ?',
      deliveryYes: 'Oui, nous livrons',
      deliveryNo: 'Non, retrait sur place',
      autoNote: 'Progression enregistrée automatiquement. Vous pouvez reprendre plus tard.',
      previewTitle: 'Configuration suggérée pour votre activité',
      previewSafety: 'Aucun faux prix, stock ou tarif de livraison n’est créé — vous confirmerez vos données réelles ensuite.',
      suggestedCats: 'Catégories suggérées :',
      suggestedVariants: 'Variantes activées :',
      suggestedFaqs: 'Modèles FAQ modifiables :',
      finishBtn: 'Configurer ma boutique automatiquement',
      continueLater: 'Continuer plus tard',
    },
    en: {
      heading: "Let's get your business ready.",
      subheading: 'Answer 5 quick questions — we will configure safe defaults automatically in one minute.',
      step1: 'Step 1 of 2 · Essential Questions',
      step2: 'Step 2 of 2 · Suggested Store Setup',
      q1: '1. What is your business name?',
      q1Placeholder: 'e.g. Atlas Fashion Store',
      q2: '2. What do you sell?',
      q3: '3. Which language do your customers use?',
      q4: '4. Which currency do you use?',
      q5: '5. Do you offer delivery?',
      deliveryYes: 'Yes, we offer delivery',
      deliveryNo: 'No, pickup only',
      autoNote: 'Progress saves automatically. You can leave and continue anytime.',
      previewTitle: 'Suggested Configuration for Your Store',
      previewSafety: 'Strict truthfulness: we never invent fake products, prices, stock, or delivery fees.',
      suggestedCats: 'Suggested product categories:',
      suggestedVariants: 'Enabled product variants/specs:',
      suggestedFaqs: 'Editable FAQ templates:',
      finishBtn: 'Set Up My Store Automatically',
      continueLater: 'Save & Continue Later',
    },
  }[language];

  const progressPct = step === 1 ? 50 : 100;

  return (
    <div className="max-w-3xl mx-auto py-4 sm:py-6">
      <Card padding="lg" className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[#FF7A36]">
              {step === 1 ? titles.step1 : titles.step2}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#172033] dark:text-[#F8FAFC] mt-1">
              {titles.heading}
            </h1>
            <p className="text-xs sm:text-sm text-[#667085] dark:text-[#A8B3C7] mt-1">
              {titles.subheading}
            </p>
          </div>
          <span className="font-mono-num text-sm font-bold text-[#FF7A36]">
            {progressPct}%
          </span>
        </div>

        <div className="h-2 w-full rounded-full bg-[#F1F5F9] dark:bg-[#1E293B] overflow-hidden">
          <div
            className="h-full bg-[#FF7A36] transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {step === 1 ? (
          <div className="space-y-6">
            {/* Q1: Business Name */}
            <InputField
              label={titles.q1}
              value={workspace.business.name}
              placeholder={titles.q1Placeholder}
              onChange={(e) =>
                onUpdateWorkspace((prev) => ({
                  ...prev,
                  business: { ...prev.business, name: e.target.value, updatedAt: new Date().toISOString() },
                  knowledge: { ...prev.knowledge, businessName: e.target.value },
                }))
              }
            />

            {/* Q2: What do you sell (visual icon cards) */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                {titles.q2}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {CATEGORY_OPTIONS.map((cat) => {
                  const selected = workspace.business.category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        onUpdateWorkspace((prev) => ({
                          ...prev,
                          business: { ...prev.business, category: cat.id, updatedAt: new Date().toISOString() },
                        }))
                      }
                      className={`text-start p-3 rounded-xl border transition-colors cursor-pointer flex items-start gap-3 ${
                        selected
                          ? 'border-[#FF7A36] bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/15 text-[#172033] dark:text-[#F8FAFC]'
                          : 'border-[#E5E7EB] dark:border-[#263247] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]'
                      }`}
                    >
                      <span className={`mt-0.5 shrink-0 ${selected ? 'text-[#FF7A36]' : 'text-[#667085]'}`}>
                        {cat.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{cat.label[language]}</div>
                        <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] truncate mt-0.5">
                          {cat.example[language]}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Q3 & Q4: Language & Currency */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                  {titles.q3}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'ar', label: 'العربية' },
                      { id: 'fr', label: 'Français' },
                      { id: 'en', label: 'English' },
                    ] as const
                  ).map((lng) => {
                    const active = language === lng.id;
                    return (
                      <button
                        key={lng.id}
                        type="button"
                        onClick={() => {
                          onChangeLanguage(lng.id);
                          onUpdateWorkspace((prev) => ({
                            ...prev,
                            business: { ...prev.business, language: lng.id },
                            aiSettings: { ...prev.aiSettings, defaultLanguage: lng.id },
                          }));
                        }}
                        className={`h-10 rounded-xl border text-xs font-semibold cursor-pointer ${
                          active
                            ? 'border-[#FF7A36] bg-[#101828] text-white dark:bg-[#FF7A36]'
                            : 'border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {lng.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                  {titles.q4}
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {(['DZD', 'EUR', 'USD', 'MAD', 'TND'] as Currency[]).map((cur) => {
                    const active = workspace.business.currency === cur;
                    return (
                      <button
                        key={cur}
                        type="button"
                        onClick={() =>
                          onUpdateWorkspace((prev) => ({
                            ...prev,
                            business: { ...prev.business, currency: cur },
                          }))
                        }
                        className={`h-10 rounded-xl border font-mono-num text-xs font-bold cursor-pointer ${
                          active
                            ? 'border-[#FF7A36] bg-[#101828] text-white dark:bg-[#FF7A36]'
                            : 'border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {cur}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Q5: Offer Delivery? */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                {titles.q5}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      business: { ...prev.business, offersDelivery: true },
                    }))
                  }
                  className={`p-3 rounded-xl border text-start flex items-center gap-3 cursor-pointer ${
                    offersDelivery
                      ? 'border-[#FF7A36] bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/15'
                      : 'border-[#E5E7EB] dark:border-[#263247]'
                  }`}
                >
                  <Truck className={`w-5 h-5 ${offersDelivery ? 'text-[#FF7A36]' : 'text-[#667085]'}`} />
                  <span className="text-xs font-bold">{titles.deliveryYes}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      business: { ...prev.business, offersDelivery: false },
                    }))
                  }
                  className={`p-3 rounded-xl border text-start flex items-center gap-3 cursor-pointer ${
                    !offersDelivery
                      ? 'border-[#FF7A36] bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/15'
                      : 'border-[#E5E7EB] dark:border-[#263247]'
                  }`}
                >
                  <Home className={`w-5 h-5 ${!offersDelivery ? 'text-[#FF7A36]' : 'text-[#667085]'}`} />
                  <span className="text-xs font-bold">{titles.deliveryNo}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                <CheckCircle2 className="w-4 h-4 text-[#16A36A]" />
                <span>{titles.previewTitle}</span>
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {titles.previewSafety}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
                <div>
                  <div className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
                    {titles.suggestedCats}
                  </div>
                  <div className="text-[#667085] dark:text-[#A8B3C7] mt-1">
                    {preset.suggestedCategories.join(' · ')}
                  </div>
                </div>
                <div>
                  <div className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
                    {titles.suggestedVariants}
                  </div>
                  <div className="text-[#667085] dark:text-[#A8B3C7] mt-1">
                    {preset.enableSizes
                      ? `${language === 'ar' ? 'مقاسات' : 'Sizes'}: ${preset.variantHints.sizes.join(', ')}`
                      : language === 'ar'
                      ? 'مواصفات تقنية'
                      : 'Technical specs'}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] mb-1.5">
                  {titles.suggestedFaqs}
                </div>
                <ul className="space-y-1.5 text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {preset.editableFaqTemplates.map((faq) => (
                    <li key={faq.id}>
                      • <strong className="text-[#172033] dark:text-[#F8FAFC]">{faq.question}</strong> — {faq.answer}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
          {titles.autoNote}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E5E7EB] dark:border-[#263247]">
          <div className="flex items-center gap-2">
            {step === 2 && (
              <Button variant="outline" onClick={() => goStep(1)}>
                {t.common.back}
              </Button>
            )}
            {onExitLater && (
              <Button variant="ghost" onClick={onExitLater}>
                {titles.continueLater}
              </Button>
            )}
          </div>

          {step === 1 ? (
            <Button
              variant="primary"
              disabled={!workspace.business.name.trim()}
              onClick={() => goStep(2)}
            >
              {t.common.next}
            </Button>
          ) : (
            <Button
              variant="primary"
              icon={<Sparkles className="w-4 h-4" />}
              onClick={handleFinishWithAutoPilot}
            >
              {titles.finishBtn}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
};
