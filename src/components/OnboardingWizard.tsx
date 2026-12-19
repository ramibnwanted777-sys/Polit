import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Home,
  Image as ImageIcon,
  MessageCircle,
  Package,
  Plus,
  Shirt,
  Sparkles,
  Store,
  Trash2,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import type { AiTone, Currency, DeliveryArea, Language, Product } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { buildCategoryPreset, type StoreCategoryId } from '../shared/autopilot';
import { validateStoreBasics } from '../shared/storeProfile';
import { getTranslations } from '../shared/i18n';
import { Button, Card, InputField, SelectField, ToggleSwitch } from './ui/Primitives';

interface OnboardingWizardProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onChangeLanguage: (lang: Language) => void;
  onComplete: (finalWorkspace: WorkspaceState) => void | Promise<void>;
  onExitLater?: () => void;
  onOpenIntegrations?: () => void;
}

type StepId = 1 | 2 | 3 | 4 | 5 | 6;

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

const TONES: Array<{ id: AiTone; ar: string; fr: string; en: string }> = [
  { id: 'friendly', ar: 'ودود', fr: 'Amical', en: 'Friendly' },
  { id: 'professional', ar: 'احترافي', fr: 'Professionnel', en: 'Professional' },
  { id: 'sales_expert', ar: 'خبير مبيعات', fr: 'Expert ventes', en: 'Sales expert' },
  { id: 'short_direct', ar: 'قصير ومباشر', fr: 'Court et direct', en: 'Short & direct' },
  { id: 'formal', ar: 'رسمي', fr: 'Formel', en: 'Formal' },
  { id: 'sales_oriented', ar: 'موجّه للبيع', fr: 'Orienté vente', en: 'Sales oriented' },
];

const inputClass =
  'w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm text-[#172033] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40';

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onChangeLanguage,
  onComplete,
  onExitLater,
  onOpenIntegrations,
}) => {
  const t = getTranslations(language);
  const tx = (ar: string, fr: string, en: string) =>
    language === 'ar' ? ar : language === 'fr' ? fr : en;

  const [step, setStep] = useState<StepId>(() => {
    if (workspace.business.onboardingCompleted) return 1;
    const saved = Number(workspace.business.onboardingStep) || 1;
    return Math.min(5, Math.max(1, saved)) as StepId;
  });
  const [finishing, setFinishing] = useState(false);

  // Step 2: delivery area form
  const [areaName, setAreaName] = useState('');
  const [areaFee, setAreaFee] = useState('500');
  const [areaDays, setAreaDays] = useState('1-3');

  // Step 3: product form
  const [productName, setProductName] = useState('');
  const [productSku, setProductSku] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [productStock, setProductStock] = useState('0');
  const [productSizes, setProductSizes] = useState('');
  const [productColors, setProductColors] = useState('');
  const [productError, setProductError] = useState<string | null>(null);

  const business = workspace.business;
  const preset = useMemo(
    () => buildCategoryPreset(business.category, language),
    [business.category, language]
  );

  // Fill essential defaults once so the merchant can review and change them.
  useEffect(() => {
    if (business.ownerName && business.email && business.country) return;
    const owner = workspace.teamMembers.find((member) => member.role === 'owner');
    onUpdateWorkspace((prev) => ({
      ...prev,
      business: {
        ...prev.business,
        ownerName: prev.business.ownerName || owner?.displayName || '',
        email: prev.business.email || prev.knowledge.contactEmail || owner?.email || '',
        country: prev.business.country || 'Algeria',
      },
    }));
    // Run only on first mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateBusiness = (patch: Partial<WorkspaceState['business']>) => {
    onUpdateWorkspace((prev) => ({
      ...prev,
      business: { ...prev.business, ...patch, updatedAt: new Date().toISOString() },
    }));
  };

  const updateKnowledge = (patch: Partial<WorkspaceState['knowledge']>) => {
    onUpdateWorkspace((prev) => ({
      ...prev,
      knowledge: { ...prev.knowledge, ...patch, updatedAt: new Date().toISOString() },
    }));
  };

  const updateAi = (patch: Partial<WorkspaceState['aiSettings']>) => {
    onUpdateWorkspace((prev) => ({
      ...prev,
      aiSettings: { ...prev.aiSettings, ...patch, updatedAt: new Date().toISOString() },
    }));
  };

  const goStep = (next: StepId) => {
    setStep(next);
    updateBusiness({ onboardingStep: next });
  };

  const basicsCheck = validateStoreBasics({
    name: business.name || '',
    ownerName: business.ownerName || '',
    email: business.email || '',
    phone: business.phone || '',
    country: business.country || '',
    wilaya: business.wilaya || '',
    city: business.city || '',
    address: business.address || '',
  });

  const addDeliveryArea = () => {
    if (!areaName.trim()) return;
    const area: DeliveryArea = {
      id: `area_${Date.now().toString(36)}`,
      name: areaName.trim(),
      fee: Math.max(0, Number(areaFee) || 0),
      estimatedDays: areaDays.trim() || '1-3',
    };
    updateBusiness({ deliveryAreas: [...business.deliveryAreas, area] });
    setAreaName('');
  };

  const addProduct = () => {
    setProductError(null);
    if (!productName.trim()) {
      setProductError(tx('اسم المنتج مطلوب.', 'Le nom du produit est requis.', 'Product name is required.'));
      return;
    }
    const price = Number(productPrice);
    if (!Number.isFinite(price) || price < 0) {
      setProductError(tx('أدخل سعراً صحيحاً.', 'Entrez un prix valide.', 'Enter a valid price.'));
      return;
    }
    const now = new Date().toISOString();
    const product: Product = {
      id: `prod_${Date.now().toString(36)}`,
      businessId: business.id,
      name: productName.trim(),
      description: '',
      sku: productSku.trim() || `SKU-${workspace.products.length + 1}`,
      category: business.category,
      price,
      stockQuantity: Math.max(0, Math.floor(Number(productStock) || 0)),
      available: true,
      sizes: productSizes.split(',').map((v) => v.trim()).filter(Boolean).slice(0, 20),
      colors: productColors.split(',').map((v) => v.trim()).filter(Boolean).slice(0, 20),
      createdAt: now,
      updatedAt: now,
    };
    onUpdateWorkspace((prev) => ({ ...prev, products: [...prev.products, product] }));
    setProductName('');
    setProductSku('');
    setProductPrice('');
    setProductStock('0');
    setProductSizes('');
    setProductColors('');
  };

  const handleFinish = async () => {
    if (!basicsCheck.ok) {
      setStep(1);
      return;
    }
    const now = new Date().toISOString();
    const storeName = business.name.trim();
    const finalWorkspace: WorkspaceState = {
      ...workspace,
      business: {
        ...business,
        name: storeName,
        returnPolicy: business.returnPolicy || workspace.knowledge.returnsPolicy || '',
        exchangePolicy: business.exchangePolicy || '',
        onboardingCompleted: true,
        onboardingStep: 6,
        updatedAt: now,
      },
      knowledge: {
        ...workspace.knowledge,
        businessId: business.id,
        businessName: storeName,
        description: business.description || workspace.knowledge.description,
        contactEmail: business.email || workspace.knowledge.contactEmail,
        contactPhone: business.phone || workspace.knowledge.contactPhone,
        workingHours: business.workingHours || workspace.knowledge.workingHours,
        deliveryPolicy: workspace.knowledge.deliveryPolicy,
        returnsPolicy: business.returnPolicy || workspace.knowledge.returnsPolicy || '',
        refundPolicy: workspace.knowledge.refundPolicy,
        updatedAt: now,
      },
      aiSettings: {
        ...workspace.aiSettings,
        businessId: business.id,
        defaultLanguage: business.language,
        updatedAt: now,
      },
    };
    setFinishing(true);
    try {
      onUpdateWorkspace(() => finalWorkspace);
      await onComplete(finalWorkspace);
    } finally {
      setFinishing(false);
    }
  };

  const steps: Array<{ id: StepId; label: string }> = [
    { id: 1, label: tx('الأساسيات', 'Essentiels', 'Basics') },
    { id: 2, label: tx('التوصيل والسياسات', 'Livraison & politiques', 'Delivery & policies') },
    { id: 3, label: tx('المنتجات', 'Produits', 'Products') },
    { id: 4, label: tx('القنوات', 'Canaux', 'Channels') },
    { id: 5, label: tx('إعدادات الذكاء', 'Préférences IA', 'AI preferences') },
    { id: 6, label: tx('المراجعة', 'Vérification', 'Review') },
  ];

  const progressPct = Math.round((step / 6) * 100);
  const channelRows = [
    { id: 'messenger' as const, label: 'Facebook Messenger' },
    { id: 'instagram' as const, label: 'Instagram' },
    { id: 'whatsapp' as const, label: 'WhatsApp' },
  ];

  return (
    <div className="max-w-4xl mx-auto py-4 sm:py-6">
      <Card padding="lg" className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[#FF7A36]">
              {tx(
                `الخطوة ${step} من 6 · إعداد متجرك`,
                `Étape ${step} sur 6 · Configuration de votre boutique`,
                `Step ${step} of 6 · Store setup`
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#172033] dark:text-[#F8FAFC] mt-1">
              {tx('لنجهّز متجرك بشكل كامل.', 'Configurons votre boutique.', 'Let us set up your store.')}
            </h1>
            <p className="text-xs sm:text-sm text-[#667085] dark:text-[#A8B3C7] mt-1">
              {tx(
                'أدخل معلومات متجرك الحقيقية. يمكنك تعديل كل شيء لاحقاً من لوحة التحكم.',
                'Saisissez les vraies informations de votre boutique. Tout reste modifiable dans votre tableau de bord.',
                'Enter your real business information. You can edit everything later from your dashboard.'
              )}
            </p>
          </div>
          <span className="font-mono-num text-sm font-bold text-[#FF7A36]">{progressPct}%</span>
        </div>

        <div className="h-2 w-full rounded-full bg-[#F1F5F9] dark:bg-[#1E293B] overflow-hidden">
          <div className="h-full bg-[#FF7A36] transition-all duration-200" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {steps.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 1 || basicsCheck.ok || item.id < step) goStep(item.id);
              }}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer border ${
                step === item.id
                  ? 'bg-[#101828] text-white border-[#101828] dark:bg-[#FF7A36] dark:border-[#FF7A36]'
                  : 'bg-white dark:bg-[#0B1220] text-[#667085] dark:text-[#A8B3C7] border-[#E5E7EB] dark:border-[#263247]'
              }`}
            >
              {item.id}. {item.label}
            </button>
          ))}
        </div>

        {step === 1 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <InputField
                label={tx('اسم المتجر *', 'Nom de la boutique *', 'Store name *')}
                value={business.name}
                placeholder={tx('مثال: متجر النخبة للأزياء', 'Ex: Boutique Atlas', 'e.g. Atlas Fashion Store')}
                onChange={(e) => {
                  const value = e.target.value;
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, name: value, updatedAt: new Date().toISOString() },
                    knowledge: { ...prev.knowledge, businessName: value },
                  }));
                }}
              />
              <InputField
                label={tx('اسم المالك *', 'Nom du propriétaire *', 'Owner name *')}
                value={business.ownerName || ''}
                onChange={(e) => updateBusiness({ ownerName: e.target.value })}
              />
              <InputField
                label={tx('البريد الإلكتروني للعمل *', 'E-mail professionnel *', 'Business email *')}
                type="email"
                value={business.email || ''}
                onChange={(e) => updateBusiness({ email: e.target.value })}
              />
              <InputField
                label={tx('هاتف العمل *', 'Téléphone professionnel *', 'Business phone *')}
                value={business.phone || ''}
                onChange={(e) => updateBusiness({ phone: e.target.value })}
              />
              <InputField
                label={tx('شعار المتجر (رابط صورة)', 'Logo de la boutique (URL)', 'Store logo (image URL)')}
                value={business.logoUrl || ''}
                placeholder="https://..."
                onChange={(e) => updateBusiness({ logoUrl: e.target.value })}
              />
              <div className="flex items-end">
                {business.logoUrl ? (
                  <div className="flex items-center gap-3">
                    <img
                      src={business.logoUrl}
                      alt={tx('شعار المتجر', 'Logo de la boutique', 'Store logo')}
                      className="w-14 h-14 rounded-xl object-cover border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC]"
                    />
                    <span className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                      <ImageIcon className="w-4 h-4 inline-block me-1" />
                      {tx('معاينة الشعار', 'Aperçu du logo', 'Logo preview')}
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] flex items-center gap-2">
                    <Store className="w-4 h-4" />
                    {tx('أضف رابط شعار متجرك (اختياري).', 'Ajoutez le lien de votre logo (optionnel).', 'Add your logo link (optional).')}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                {tx('فئة النشاط *', 'Catégorie d’activité *', 'Business category *')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {CATEGORY_OPTIONS.map((cat) => {
                  const selected = business.category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => updateBusiness({ category: cat.id })}
                      className={`text-start p-3 rounded-xl border transition-colors cursor-pointer flex items-start gap-3 ${
                        selected
                          ? 'border-[#FF7A36] bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/15'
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <InputField
                label={tx('البلد *', 'Pays *', 'Country *')}
                value={business.country || ''}
                onChange={(e) => updateBusiness({ country: e.target.value })}
              />
              <InputField
                label={tx('الولاية *', 'Wilaya *', 'Wilaya *')}
                value={business.wilaya || ''}
                onChange={(e) => updateBusiness({ wilaya: e.target.value })}
              />
              <InputField
                label={tx('المدينة *', 'Ville *', 'City *')}
                value={business.city || ''}
                onChange={(e) => updateBusiness({ city: e.target.value })}
              />
              <InputField
                label={tx('العنوان الكامل *', 'Adresse complète *', 'Full address *')}
                value={business.address || ''}
                onChange={(e) => updateBusiness({ address: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium">{tx('لغة المتجر المفضلة', 'Langue préférée', 'Preferred language')}</div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'ar', label: 'العربية' },
                      { id: 'fr', label: 'Français' },
                      { id: 'en', label: 'English' },
                    ] as const
                  ).map((lng) => (
                    <button
                      key={lng.id}
                      type="button"
                      onClick={() => {
                        onChangeLanguage(lng.id);
                        updateBusiness({ language: lng.id });
                        updateAi({ defaultLanguage: lng.id });
                      }}
                      className={`h-10 rounded-xl border text-xs font-semibold cursor-pointer ${
                        language === lng.id
                          ? 'border-[#FF7A36] bg-[#101828] text-white dark:bg-[#FF7A36]'
                          : 'border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC]'
                      }`}
                    >
                      {lng.label}
                    </button>
                  ))}
                </div>
              </div>
              <SelectField
                label={tx('العملة', 'Devise', 'Currency')}
                value={business.currency}
                onChange={(e) => updateBusiness({ currency: e.target.value as Currency })}
              >
                {['DZD', 'EUR', 'USD', 'MAD', 'TND'].map((cur) => (
                  <option key={cur} value={cur}>
                    {cur}
                  </option>
                ))}
              </SelectField>
            </div>

            {!basicsCheck.ok && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300">
                {tx(
                  'أكمل الحقول المطلوبة: اسم المتجر، المالك، البريد، الهاتف، البلد، الولاية، المدينة، والعنوان.',
                  'Complétez les champs requis : boutique, propriétaire, e-mail, téléphone, pays, wilaya, ville et adresse.',
                  'Complete the required fields: store, owner, email, phone, country, wilaya, city, and address.'
                )}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <InputField
                label={tx('ساعات العمل', 'Horaires de travail', 'Working hours')}
                value={business.workingHours}
                placeholder={tx('مثال: السبت-الخميس 09:00-18:00', 'Ex: Sam-Jeu 09:00-18:00', 'e.g. Sat-Thu 09:00-18:00')}
                onChange={(e) => updateBusiness({ workingHours: e.target.value })}
              />
              <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3">
                <ToggleSwitch
                  checked={business.offersDelivery !== false}
                  onChange={(offersDelivery) => updateBusiness({ offersDelivery })}
                  label={tx('نوفر خدمة التوصيل', 'Nous proposons la livraison', 'We offer delivery')}
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Truck className="w-4 h-4 text-[#FF7A36]" />
                {tx('مناطق وأسعار التوصيل', 'Zones et tarifs de livraison', 'Delivery areas and fees')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-5">
                  <InputField
                    label={tx('الولاية / المنطقة', 'Wilaya / zone', 'Wilaya / area')}
                    value={areaName}
                    onChange={(e) => setAreaName(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-3">
                  <InputField
                    label={tx('السعر', 'Frais', 'Fee')}
                    type="number"
                    min={0}
                    value={areaFee}
                    onChange={(e) => setAreaFee(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <InputField
                    label={tx('المدة', 'Délai', 'Days')}
                    value={areaDays}
                    onChange={(e) => setAreaDays(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button variant="outline" className="w-full" icon={<Plus className="w-4 h-4" />} onClick={addDeliveryArea}>
                    {t.common.add}
                  </Button>
                </div>
              </div>
              {business.deliveryAreas.length > 0 && (
                <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] border border-[#E5E7EB] dark:border-[#263247] rounded-xl">
                  {business.deliveryAreas.map((area) => (
                    <div key={area.id} className="flex items-center justify-between gap-3 p-3 text-xs">
                      <span className="font-semibold">{area.name}</span>
                      <span className="text-[#667085] dark:text-[#A8B3C7]">
                        {area.fee} {business.currency} · {area.estimatedDays}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${area.name}`}
                        onClick={() =>
                          updateBusiness({
                            deliveryAreas: business.deliveryAreas.filter((a) => a.id !== area.id),
                          })
                        }
                        className="p-1.5 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-medium">{tx('سياسة التوصيل', 'Politique de livraison', 'Delivery policy')}</label>
                <textarea
                  rows={4}
                  value={workspace.knowledge.deliveryPolicy}
                  onChange={(e) => updateKnowledge({ deliveryPolicy: e.target.value })}
                  className={`mt-1.5 ${inputClass}`}
                />
              </div>
              <div>
                <label className="text-xs font-medium">{tx('سياسة الإرجاع', 'Politique de retour', 'Return policy')}</label>
                <textarea
                  rows={4}
                  value={business.returnPolicy || ''}
                  onChange={(e) => {
                    updateBusiness({ returnPolicy: e.target.value });
                    updateKnowledge({ returnsPolicy: e.target.value });
                  }}
                  className={`mt-1.5 ${inputClass}`}
                />
              </div>
              <div>
                <label className="text-xs font-medium">{tx('سياسة الاستبدال', 'Politique d’échange', 'Exchange policy')}</label>
                <textarea
                  rows={4}
                  value={business.exchangePolicy || ''}
                  onChange={(e) => updateBusiness({ exchangePolicy: e.target.value })}
                  className={`mt-1.5 ${inputClass}`}
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium">{tx('سياسة الاسترداد المالي', 'Politique de remboursement', 'Refund policy')}</label>
              <textarea
                rows={2}
                value={workspace.knowledge.refundPolicy}
                onChange={(e) => updateKnowledge({ refundPolicy: e.target.value })}
                className={`mt-1.5 ${inputClass}`}
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <InputField
                label={tx('اسم المنتج', 'Nom du produit', 'Product name')}
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
              />
              <InputField
                label={tx('رمز المنتج SKU (اختياري)', 'SKU (optionnel)', 'SKU (optional)')}
                value={productSku}
                onChange={(e) => setProductSku(e.target.value)}
              />
              <InputField
                label={tx('السعر', 'Prix', 'Price')}
                type="number"
                min={0}
                value={productPrice}
                onChange={(e) => setProductPrice(e.target.value)}
              />
              <InputField
                label={tx('المخزون', 'Stock', 'Stock quantity')}
                type="number"
                min={0}
                value={productStock}
                onChange={(e) => setProductStock(e.target.value)}
              />
              <InputField
                label={tx('المقاسات (مفصولة بفاصلة)', 'Tailles (séparées par une virgule)', 'Sizes (comma separated)')}
                value={productSizes}
                placeholder="S, M, L, XL"
                onChange={(e) => setProductSizes(e.target.value)}
              />
              <InputField
                label={tx('الألوان (مفصولة بفاصلة)', 'Couleurs (séparées par une virgule)', 'Colors (comma separated)')}
                value={productColors}
                placeholder={tx('أسود، أبيض', 'Noir, Blanc', 'Black, White')}
                onChange={(e) => setProductColors(e.target.value)}
              />
            </div>
            {productError && <div className="text-xs text-[#E5484D]">{productError}</div>}
            <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={addProduct}>
              {tx('إضافة المنتج', 'Ajouter le produit', 'Add product')}
            </Button>

            {workspace.products.length > 0 ? (
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] border border-[#E5E7EB] dark:border-[#263247] rounded-xl">
                {workspace.products.map((product) => (
                  <div key={product.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div>
                      <div className="text-sm font-semibold flex items-center gap-2">
                        <Package className="w-4 h-4 text-[#FF7A36]" />
                        {product.name}
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                        {product.sku} · {product.price} {business.currency} · {tx('المخزون', 'Stock', 'Stock')}: {product.stockQuantity}
                        {product.sizes.length > 0 ? ` · ${product.sizes.join(', ')}` : ''}
                        {product.colors.length > 0 ? ` · ${product.colors.join(', ')}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete ${product.name}`}
                      onClick={() =>
                        onUpdateWorkspace((prev) => ({
                          ...prev,
                          products: prev.products.filter((p) => p.id !== product.id),
                        }))
                      }
                      className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {tx(
                  'أضف منتجاتك الحقيقية الآن أو لاحقاً من صفحة المنتجات. لا ننشئ أسعاراً أو مخزوناً وهمياً.',
                  'Ajoutez vos vrais produits maintenant ou plus tard depuis la page Produits. Aucun prix ou stock fictif n’est créé.',
                  'Add your real products now or later from the Products page. No fake prices or stock are created.'
                )}
              </p>
            )}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {tx(
                'اربط حسابات عملك الرسمية. يتم الربط عبر OAuth الرسمي من صفحة التكاملات، ولا نعرض اتصالاً ناجحاً دون ربط حقيقي.',
                'Connectez vos comptes professionnels officiels. La connexion se fait via OAuth depuis la page Intégrations ; aucun succès n’est simulé.',
                'Connect your official business accounts. Connection uses official OAuth from the Integrations page. No success is simulated.'
              )}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {channelRows.map((channel) => {
                const integration = workspace.integrations.find((item) => item.channel === channel.id);
                const isConnected = integration?.status === 'connected';
                return (
                  <div
                    key={channel.id}
                    className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-4 space-y-2"
                  >
                    <div className="flex items-center gap-2 text-sm font-bold">
                      <MessageCircle className="w-4 h-4 text-[#FF7A36]" />
                      {channel.label}
                    </div>
                    <div className={`text-xs font-semibold ${isConnected ? 'text-emerald-600' : 'text-[#667085] dark:text-[#A8B3C7]'}`}>
                      {isConnected
                        ? `${tx('متصل', 'Connecté', 'Connected')}: ${integration?.accountName || ''}`
                        : channel.id === 'messenger'
                        ? tx('غير متصل — جاهز للربط الرسمي', 'Non connecté — prêt pour OAuth', 'Not connected — ready for OAuth')
                        : tx('قريباً — الربط غير متاح بعد', 'Bientôt — connexion pas encore disponible', 'Coming soon — connection not available yet')}
                    </div>
                  </div>
                );
              })}
            </div>
            {onOpenIntegrations && (
              <Button variant="outline" onClick={onOpenIntegrations}>
                {tx('فتح صفحة التكاملات', 'Ouvrir les intégrations', 'Open Integrations')}
              </Button>
            )}
          </div>
        )}

        {step === 5 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3">
                <ToggleSwitch
                  checked={workspace.aiSettings.enabled}
                  onChange={(enabled) => updateAi({ enabled })}
                  label={tx('تفعيل المساعد الذكي', 'Activer l’assistant IA', 'Enable AI assistant')}
                />
              </div>
              <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3">
                <ToggleSwitch
                  checked={workspace.aiSettings.autoReply}
                  onChange={(autoReply) => updateAi({ autoReply })}
                  label={tx('الرد التلقائي على الأسئلة البسيطة', 'Réponses automatiques simples', 'Auto-reply to simple questions')}
                />
              </div>
              <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3">
                <ToggleSwitch
                  checked={workspace.aiSettings.requireHumanApproval}
                  onChange={(requireHumanApproval) => updateAi({ requireHumanApproval })}
                  label={tx('موافقة التاجر قبل تأكيد الطلبات والخصومات', 'Approbation du marchand requise', 'Merchant approval required')}
                />
              </div>
              <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3">
                <ToggleSwitch
                  checked={workspace.aiSettings.hideOutOfStockRecommendations !== false}
                  onChange={(hideOutOfStockRecommendations) => updateAi({ hideOutOfStockRecommendations })}
                  label={tx('عدم اقتراح منتجات غير متوفرة', 'Ne pas proposer les produits en rupture', 'Do not suggest out-of-stock products')}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <SelectField
                label={tx('لغة الرد الافتراضية', 'Langue de réponse par défaut', 'Default reply language')}
                value={workspace.aiSettings.defaultLanguage}
                onChange={(e) => updateAi({ defaultLanguage: e.target.value as Language })}
              >
                <option value="ar">العربية</option>
                <option value="fr">Français</option>
                <option value="en">English</option>
              </SelectField>
              <SelectField
                label={tx('أسلوب الرد', 'Ton des réponses', 'Reply tone')}
                value={workspace.aiSettings.tone}
                onChange={(e) => updateAi({ tone: e.target.value as AiTone })}
              >
                {TONES.map((tone) => (
                  <option key={tone.id} value={tone.id}>
                    {language === 'ar' ? tone.ar : language === 'fr' ? tone.fr : tone.en}
                  </option>
                ))}
              </SelectField>
            </div>

            <div>
              <label className="text-xs font-medium">{tx('تعليمات المتجر للمساعد الذكي', 'Instructions du marchand pour l’IA', 'Merchant instructions for the AI')}</label>
              <textarea
                rows={3}
                value={workspace.aiSettings.businessInstructions}
                onChange={(e) => updateAi({ businessInstructions: e.target.value })}
                className={`mt-1.5 ${inputClass}`}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium">{tx('الموضوعات الممنوعة', 'Sujets interdits', 'Restricted subjects')}</label>
                <textarea
                  rows={2}
                  value={workspace.aiSettings.restrictedSubjects}
                  onChange={(e) => updateAi({ restrictedSubjects: e.target.value })}
                  className={`mt-1.5 ${inputClass}`}
                />
              </div>
              <div>
                <label className="text-xs font-medium">{tx('قواعد التصعيد للتاجر', 'Règles d’escalade au marchand', 'Escalation rules to the merchant')}</label>
                <textarea
                  rows={2}
                  value={workspace.aiSettings.escalationRules}
                  onChange={(e) => updateAi({ escalationRules: e.target.value })}
                  className={`mt-1.5 ${inputClass}`}
                />
              </div>
            </div>
          </div>
        )}

        {step === 6 && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold">
                <CheckCircle2 className="w-4 h-4 text-[#16A36A]" />
                {tx('ملخص إعداد متجرك', 'Résumé de la configuration', 'Store setup summary')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div><span className="font-semibold">{tx('المتجر', 'Boutique', 'Store')}:</span> {business.name}</div>
                <div><span className="font-semibold">{tx('المالك', 'Propriétaire', 'Owner')}:</span> {business.ownerName || '—'}</div>
                <div><span className="font-semibold">{tx('البريد', 'E-mail', 'Email')}:</span> {business.email || '—'}</div>
                <div><span className="font-semibold">{tx('الهاتف', 'Téléphone', 'Phone')}:</span> {business.phone || '—'}</div>
                <div><span className="font-semibold">{tx('الموقع', 'Localisation', 'Location')}:</span> {[business.wilaya, business.city, business.country].filter(Boolean).join(', ') || '—'}</div>
                <div><span className="font-semibold">{tx('العنوان', 'Adresse', 'Address')}:</span> {business.address || '—'}</div>
                <div><span className="font-semibold">{tx('اللغة والعملة', 'Langue & devise', 'Language & currency')}:</span> {business.language.toUpperCase()} · {business.currency}</div>
                <div><span className="font-semibold">{tx('منتجات', 'Produits', 'Products')}:</span> {workspace.products.length}</div>
                <div><span className="font-semibold">{tx('مناطق التوصيل', 'Zones de livraison', 'Delivery areas')}:</span> {business.deliveryAreas.length}</div>
                <div><span className="font-semibold">{tx('المساعد الذكي', 'Assistant IA', 'AI assistant')}:</span> {workspace.aiSettings.enabled ? tx('مفعّل', 'Activé', 'Enabled') : tx('متوقف', 'Désactivé', 'Off')}</div>
              </div>
              <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                {tx(
                  'لن تُنشأ أي أسعار أو مخزون أو سياسات وهمية. كل ما تدخله يُحفظ في مساحة عملك الخاصة.',
                  'Aucun prix, stock ou politique fictif n’est créé. Tout est enregistré dans votre espace privé.',
                  'No fake prices, stock, or policies are created. Everything is saved in your private workspace.'
                )}
              </p>
              <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                {tx('فئات مقترحة', 'Catégories suggérées', 'Suggested categories')}: {preset.suggestedCategories.join(' · ')}
              </div>
            </div>
          </div>
        )}

        <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
          {tx(
            'يتم حفظ تقدمك تلقائياً. يمكنك الخروج والمتابعة في أي وقت.',
            'Votre progression est enregistrée automatiquement. Vous pouvez quitter et reprendre plus tard.',
            'Your progress saves automatically. You can leave and continue later.'
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E5E7EB] dark:border-[#263247]">
          <div className="flex items-center gap-2">
            {step > 1 && (
              <Button variant="outline" onClick={() => goStep((step - 1) as StepId)}>
                {t.common.back}
              </Button>
            )}
            {onExitLater && (
              <Button variant="ghost" onClick={onExitLater}>
                {tx('حفظ والمتابعة لاحقاً', 'Enregistrer et continuer plus tard', 'Save & continue later')}
              </Button>
            )}
          </div>

          {step < 6 ? (
            <Button
              variant="primary"
              disabled={step === 1 && !basicsCheck.ok}
              onClick={() => goStep((step + 1) as StepId)}
            >
              {t.common.next}
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={finishing}
              disabled={!basicsCheck.ok}
              icon={<Sparkles className="w-4 h-4" />}
              onClick={() => void handleFinish()}
            >
              {tx('حفظ وبدء استخدام المتجر', 'Enregistrer et ouvrir la boutique', 'Save and open my store')}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
};
