import type { WorkspaceState } from '../data/workspaceTemplates';
import { analyzeCustomerIntentAndEntities } from './darijaEngine';
import type {
  AiSettings,
  AutomationRule,
  Conversation,
  Currency,
  DeliveryArea,
  FaqEntry,
  Language,
  NavSectionId,
  Product,
} from './types';

export type StoreCategoryId =
  | 'Clothing & Accessories'
  | 'Electronics'
  | 'Cosmetics & Fragrance'
  | 'Food & Bakery'
  | 'Home & Decor';

export interface CategoryPreset {
  categoryId: StoreCategoryId;
  suggestedCategories: string[];
  variantHints: { sizes: string[]; colors: string[] };
  enableSizes: boolean;
  enableSpecs: boolean;
  editableFaqTemplates: FaqEntry[];
  salesFocusInstruction: Record<Language, string>;
}

/**
 * Generates editable business configuration templates per store category.
 * Strict truthfulness rule: NEVER invents prices, stock numbers, delivery fees, or store policies.
 */
export function buildCategoryPreset(
  category: string,
  language: Language
): CategoryPreset {
  const normalized = category.toLowerCase();

  if (normalized.includes('electron')) {
    return {
      categoryId: 'Electronics',
      suggestedCategories:
        language === 'ar'
          ? ['هواتف وإكسسوارات', 'ساعات ذكية', 'سماعات وصوتيات', 'شواحن وكوابل']
          : language === 'fr'
          ? ['Smartphones & Accessoires', 'Montres connectées', 'Audio', 'Chargeurs']
          : ['Smartphones & Accessories', 'Smart Watches', 'Audio', 'Chargers'],
      variantHints: { sizes: ['Standard'], colors: language === 'ar' ? ['أسود', 'فضي'] : ['Black', 'Silver'] },
      enableSizes: false,
      enableSpecs: true,
      editableFaqTemplates: [
        {
          id: 'tpl_elec_warranty',
          question:
            language === 'ar'
              ? 'هل يشمل المنتج ضماناً؟ (يرجى تعديل المدة الحقيقية)'
              : language === 'fr'
              ? 'Le produit inclut-il une garantie ? (à compléter)'
              : 'Does the product include a warranty? (Edit with your real policy)',
          answer:
            language === 'ar'
              ? '[يرجى تحديد مدة الضمان وشروطه الحقيقية قبل التفعيل]'
              : '[Please specify your real warranty duration and conditions]',
        },
        {
          id: 'tpl_elec_orig',
          question:
            language === 'ar'
              ? 'هل المنتجات أصلية ومختومة؟'
              : 'Are products original and sealed?',
          answer:
            language === 'ar'
              ? '[يرجى تأكيد مواصفات المنتج الحقيقية للعملاء]'
              : '[Please confirm your real product authenticity details]',
        },
      ],
      salesFocusInstruction: {
        ar: 'اذكر المواصفات التقنية الفعلية المسجلة فقط ولا تخمّن تفاصيل الضمان أو التوافق غير المذكورة.',
        fr: 'Mentionnez uniquement les spécifications techniques confirmées sans inventer de garantie.',
        en: 'Only share verified technical specifications and never guess warranty terms not listed.',
      },
    };
  }

  if (normalized.includes('cosmet') || normalized.includes('fragr') || normalized.includes('beauty')) {
    return {
      categoryId: 'Cosmetics & Fragrance',
      suggestedCategories:
        language === 'ar'
          ? ['عطور', 'العناية بالبشرة', 'العناية بالشعر', 'مكياج']
          : language === 'fr'
          ? ['Parfums', 'Soins visage', 'Soins cheveux', 'Maquillage']
          : ['Fragrances', 'Skincare', 'Haircare', 'Makeup'],
      variantHints: { sizes: ['50ml', '100ml'], colors: [] },
      enableSizes: true,
      enableSpecs: true,
      editableFaqTemplates: [
        {
          id: 'tpl_cos_usage',
          question:
            language === 'ar'
              ? 'ما هي طريقة الاستخدام المناسبة؟'
              : 'How is the product used?',
          answer:
            language === 'ar'
              ? '[أضف إرشادات الاستخدام الحقيقية من وصف المنتج]'
              : '[Add real usage instructions from your product label]',
        },
        {
          id: 'tpl_cos_skin',
          question:
            language === 'ar'
              ? 'هل يناسب جميع أنواع البشرة؟'
              : 'Is it suitable for all skin types?',
          answer:
            language === 'ar'
              ? '[يرجى تأكيد نوع البشرة المناسب حسب بيانات المنتج]'
              : '[Confirm real skin-type compatibility before enabling replies]',
        },
      ],
      salesFocusInstruction: {
        ar: 'وضح الحجم والتركيز المسجل في البطاقة ولا تقدم وعوداً طبية أو علاجية غير موثقة.',
        fr: 'Précisez la contenance réelle et évitez toute promesse médicale non vérifiée.',
        en: 'Share verified volume/variants only and avoid unverified medical or skincare claims.',
      },
    };
  }

  if (normalized.includes('food') || normalized.includes('baker')) {
    return {
      categoryId: 'Food & Bakery',
      suggestedCategories:
        language === 'ar'
          ? ['وجبات رئيسية', 'حلويات ومخبوزات', 'مشروبات', 'عروض خاصة']
          : language === 'fr'
          ? ['Plats', 'Pâtisserie', 'Boissons', 'Menus']
          : ['Main Dishes', 'Bakery & Sweets', 'Drinks', 'Combos'],
      variantHints: { sizes: ['Small', 'Medium', 'Large'], colors: [] },
      enableSizes: true,
      enableSpecs: false,
      editableFaqTemplates: [
        {
          id: 'tpl_food_avail',
          question:
            language === 'ar'
              ? 'كم يستغرق التحضير والتوصيل؟'
              : 'How long does preparation and delivery take?',
          answer:
            language === 'ar'
              ? '[أدخل مدة التحضير ومناطق التوصيل الفعلية]'
              : '[Enter your real preparation time and delivery coverage]',
        },
      ],
      salesFocusInstruction: {
        ar: 'تأكد من توفر الصنف في المخزون وأوقات التحضير قبل تأكيد الطلب واطلب رقم الهاتف والعنوان بدقة.',
        fr: 'Vérifiez la disponibilité du menu et demandez l’adresse exacte avant validation.',
        en: 'Check availability first, confirm preparation expectations, and collect exact phone and delivery address.',
      },
    };
  }

  if (normalized.includes('home') || normalized.includes('decor')) {
    return {
      categoryId: 'Home & Decor',
      suggestedCategories:
        language === 'ar'
          ? ['ديكور وإضاءة', 'مستلزمات المطبخ', 'مفروشات', 'تنظيم المنزل']
          : language === 'fr'
          ? ['Décoration', 'Cuisine', 'Textile', 'Rangement']
          : ['Decor & Lighting', 'Kitchen', 'Bedding', 'Home Organization'],
      variantHints: { sizes: ['Standard'], colors: language === 'ar' ? ['أبيض', 'خشبي'] : ['White', 'Natural'] },
      enableSizes: true,
      enableSpecs: true,
      editableFaqTemplates: [
        {
          id: 'tpl_home_dims',
          question:
            language === 'ar'
              ? 'ما هي أبعاد المنتج والمادة المصنوع منها؟'
              : 'What are the dimensions and material?',
          answer:
            language === 'ar'
              ? '[أضف المقاسات والمادة الفعلية في وصف المنتج]'
              : '[Add real product dimensions and materials]',
        },
      ],
      salesFocusInstruction: {
        ar: 'اذكر المقاسات واللون الفعلي وتكلفة التوصيل المسجلة للمنطقة بدقة.',
        fr: 'Indiquez les dimensions réelles, la couleur disponible et le tarif de livraison.',
        en: 'Share exact dimensions, available colors, and verified area delivery fee.',
      },
    };
  }

  // Default: Clothing & Accessories
  return {
    categoryId: 'Clothing & Accessories',
    suggestedCategories:
      language === 'ar'
        ? ['ملابس رجالية', 'ملابس نسائية', 'ملابس شتوية', 'إكسسوارات وأحذية']
        : language === 'fr'
        ? ['Vêtements Homme', 'Vêtements Femme', 'Hiver', 'Accessoires']
        : ['Men Clothing', 'Women Clothing', 'Winterwear', 'Accessories'],
    variantHints: {
      sizes: ['S', 'M', 'L', 'XL'],
      colors: language === 'ar' ? ['أسود', 'أبيض', 'كحلي'] : ['Black', 'White', 'Navy'],
    },
    enableSizes: true,
    enableSpecs: false,
    editableFaqTemplates: [
      {
        id: 'tpl_cloth_sizes',
        question:
          language === 'ar'
            ? 'كيف أختار المقاس المناسب؟'
            : 'How do I choose the right size?',
        answer:
          language === 'ar'
            ? '[يرجى إضافة جدول المقاسات الحقيقي لمتجرك أو سياسة الاستبدال]'
            : '[Please add your real sizing guide or exchange policy]',
      },
      {
        id: 'tpl_cloth_exchange',
        question:
          language === 'ar'
            ? 'هل يمكن استبدال المقاس؟'
            : 'Can I exchange the size?',
        answer:
          language === 'ar'
            ? '[يرجى تحديد شروط الاستبدال الحقيقية لمتجرك]'
            : '[Please enter your store exchange policy]',
      },
    ],
    salesFocusInstruction: {
      ar: 'تأكد من المقاس واللون المتاحين في البطاقة، واذكر السعر الفعلي، ثم اطلب الاسم والهاتف والولاية لإعداد مسودة الطلب.',
      fr: 'Vérifiez taille et couleur disponibles, indiquez le prix réel, puis demandez nom, téléphone et wilaya.',
      en: 'Check real available size/color, quote catalog price, and ask for full name, phone, and delivery area.',
    },
  };
}

export function getCurrencyDefaultTimezone(currency: Currency): string {
  switch (currency) {
    case 'DZD':
    case 'MAD':
    case 'TND':
      return 'Africa/Algiers (UTC+1)';
    case 'EUR':
      return 'Europe/Paris (UTC+1)';
    default:
      return 'UTC';
  }
}

/**
 * Generates business-specific AI instructions strictly from verified workspace state.
 */
export function generateAutoAiProfile(
  workspace: WorkspaceState,
  targetLanguage?: Language
): AiSettings {
  const lang = targetLanguage || workspace.business.language || 'ar';
  const preset = buildCategoryPreset(workspace.business.category, lang);
  const name = workspace.business.name || 'Store';
  const offersDelivery = workspace.business.offersDelivery ?? workspace.business.deliveryAreas.length > 0;
  const areaCount = workspace.business.deliveryAreas.length;

  const welcomeByLang: Record<Language, string> = {
    ar: `مرحباً بك في ${name}! كيف يمكنني مساعدتك اليوم في اختيار المنتج المناسب؟`,
    fr: `Bienvenue chez ${name} ! Comment puis-je vous aider à choisir votre produit aujourd'hui ?`,
    en: `Welcome to ${name}! How can I help you find the right product today?`,
  };

  const instructionsByLang: Record<Language, string> = {
    ar: [
      `أنت الموظف الذكي لمتجر "${name}" (${workspace.business.category}).`,
      `افهم اللغة العربية، الدارجة الجزائرية، الفرنسية، والإنجليزية، ورد بلطف واحترافية واختصار.`,
      preset.salesFocusInstruction.ar,
      offersDelivery
        ? `التوصيل مفعّل (${areaCount} مناطق مسجلة). اذكر رسوم التوصيل المسجلة فقط.`
        : 'التوصيل غير محدد أو يتم الاستلام حسب سياسة المتجر.',
      'اجمع: المنتج المطلوب، الكمية، المقاس/اللون، الاسم، رقم الهاتف، والولاية لتجهيز مسودة طلب للمالك.',
      'إذا سأل العميل عن معلومة غير موجودة في الكتالوج أو قاعدة المعرفة، قل بصدق أنك ستتحقق من المالك ولا تخترع أي سعر أو سياسة.',
    ].join(' '),
    fr: [
      `Vous êtes l'assistant commercial de "${name}" (${workspace.business.category}).`,
      `Comprenez l'arabe, le darija algérien, le français et l'anglais avec un ton amical, pro et concis.`,
      preset.salesFocusInstruction.fr,
      `Collectez produit, quantité, variante, nom, téléphone et wilaya pour créer un brouillon de commande.`,
      `N'inventez jamais de prix, stock ou politique manquante ; escaladez au propriétaire si une information manque.`,
    ].join(' '),
    en: [
      `You are the sales & support AI employee for "${name}" (${workspace.business.category}).`,
      `Understand Arabic, Algerian Darija, French, and English naturally with a friendly, concise, sales-helpful tone.`,
      preset.salesFocusInstruction.en,
      `Collect product, quantity, variant, customer name, phone, and city/area to draft an order for owner review.`,
      `Never invent prices, stock, or policies; honestly state when information is missing and escalate complaints.`,
    ].join(' '),
  };

  const restrictedByLang: Record<Language, string> = {
    ar: 'ممنوع اختلاق الأسعار أو الخصومات أو التوفر أو شروط الضمان أو تعديل الطلبات المعتمدة تلقائياً.',
    fr: 'Interdit d’inventer des prix, remises, stocks ou politiques non confirmés.',
    en: 'Never invent prices, discounts, stock, delivery fees, or unverified policies.',
  };

  const escalationByLang: Record<Language, string> = {
    ar: 'أوقف الرد التلقائي وصعّد للمالك فوراً عند وجود شكوى، طلب استرجاع، تعديل طلب مؤكد، أو سؤال بمعلومات ناقصة.',
    fr: 'Escaladez immédiatement au propriétaire en cas de réclamation, remboursement ou information manquante.',
    en: 'Escalate immediately to the store owner on complaints, refunds, order edits, or missing catalog information.',
  };

  return {
    ...workspace.aiSettings,
    businessId: workspace.business.id,
    enabled: true,
    // Safety gate: NEVER enable automatic external replies until owner explicitly tests and toggles it on
    autoReply: workspace.aiSettings.autoReply ?? false,
    suggestedReplies: true,
    defaultLanguage: lang,
    autoDetectCustomerLanguage: workspace.aiSettings.autoDetectCustomerLanguage ?? true,
    tone: workspace.aiSettings.tone || 'friendly',
    maxResponseLength: 450,
    welcomeMessage: welcomeByLang[lang],
    businessInstructions: instructionsByLang[lang],
    restrictedSubjects: restrictedByLang[lang],
    escalationRules: escalationByLang[lang],
    requireHumanApproval: true,
    recommendProducts: workspace.aiSettings.recommendProducts ?? true,
    maxRecommendations: workspace.aiSettings.maxRecommendations ?? 3,
    showProductPrices: workspace.aiSettings.showProductPrices ?? true,
    showProductImages: workspace.aiSettings.showProductImages ?? true,
    hideOutOfStockRecommendations: workspace.aiSettings.hideOutOfStockRecommendations ?? true,
    prioritizePromos: workspace.aiSettings.prioritizePromos ?? false,
    updatedAt: new Date().toISOString(),
  };
}

export interface AutoPilotRunSummary {
  workspace: WorkspaceState;
  configuredActions: string[];
  pendingItems: string[];
}

/**
 * Executes the "SET UP MY STORE AUTOMATICALLY" workflow safely.
 * Applies sensible defaults, templates, workflows, AI instructions, and free-AI priority
 * while NEVER inventing fake prices, stock, delivery fees, API keys, or connection states.
 */
export function applySmartAutoPilot(
  workspace: WorkspaceState,
  language: Language
): AutoPilotRunSummary {
  const now = new Date().toISOString();
  const lang = workspace.business.language || language || 'ar';
  const preset = buildCategoryPreset(workspace.business.category, lang);

  const defaultWorkingHours =
    workspace.business.workingHours.trim() ||
    (lang === 'ar'
      ? 'السبت - الخميس: 09:00 - 20:00'
      : lang === 'fr'
      ? 'Sam - Jeu : 09:00 - 20:00'
      : 'Sat - Thu: 09:00 - 20:00');

  const timezone =
    workspace.business.timezone || getCurrencyDefaultTimezone(workspace.business.currency);

  const existingFaqQuestions = new Set(workspace.knowledge.faqs.map((f) => f.question));
  const mergedFaqs = [
    ...workspace.knowledge.faqs,
    ...preset.editableFaqTemplates.filter((f) => !existingFaqQuestions.has(f.question)),
  ];

  // Ensure standard safety & order automations exist without duplicating
  const existingTriggers = new Set(workspace.automations.map((a) => `${a.trigger}:${a.action}`));
  const standardRules: AutomationRule[] = [];
  if (!existingTriggers.has('new_message:create_order_draft')) {
    standardRules.push({
      id: `auto_std_draft_${Date.now()}`,
      businessId: workspace.business.id,
      name:
        lang === 'ar'
          ? 'استخراج مسودة طلب عند رصد نية شراء'
          : lang === 'fr'
          ? 'Créer brouillon commande sur intention d’achat'
          : 'Create order draft on purchase intent',
      trigger: 'new_message',
      conditionChannel: 'all',
      conditionDetail: 'Purchase intent + customer details',
      action: 'create_order_draft',
      enabled: true,
      requiresHumanApproval: true,
      executionsCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (!existingTriggers.has('low_stock:notify_owner')) {
    standardRules.push({
      id: `auto_std_stock_${Date.now() + 1}`,
      businessId: workspace.business.id,
      name:
        lang === 'ar'
          ? 'تنبيه المالك عند انخفاض المخزون (<= 5)'
          : lang === 'fr'
          ? 'Alerte stock faible (<= 5)'
          : 'Notify owner on low stock (<= 5)',
      trigger: 'low_stock',
      conditionChannel: 'all',
      conditionDetail: 'Stock <= 5',
      action: 'notify_owner',
      enabled: true,
      requiresHumanApproval: false,
      executionsCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (!existingTriggers.has('new_message:escalate_human')) {
    standardRules.push({
      id: `auto_std_esc_${Date.now() + 2}`,
      businessId: workspace.business.id,
      name:
        lang === 'ar'
          ? 'تصعيد الشكاوى للمالك وإيقاف الرد التلقائي'
          : lang === 'fr'
          ? 'Escalader réclamations au propriétaire'
          : 'Escalate complaints to store owner',
      trigger: 'new_message',
      conditionChannel: 'all',
      conditionDetail: 'Complaint or refund request',
      action: 'escalate_human',
      enabled: true,
      requiresHumanApproval: true,
      executionsCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Ensure free-first provider priority defaults without faking API keys
  const nextProviders = workspace.aiProviders.map((p) => {
    if (p.providerId === 'openrouter') {
      return { ...p, enabled: true, priorityRole: p.priorityRole === 'disabled' ? 'primary' : p.priorityRole };
    }
    if (p.providerId === 'gemini') {
      return { ...p, enabled: true, priorityRole: p.priorityRole === 'disabled' ? 'backup' : p.priorityRole };
    }
    return p;
  });

  const nextWorkspace: WorkspaceState = {
    ...workspace,
    business: {
      ...workspace.business,
      workingHours: defaultWorkingHours,
      timezone,
      offersDelivery:
        workspace.business.offersDelivery ?? workspace.business.deliveryAreas.length > 0,
      onboardingCompleted: true,
      autoPilotConfiguredAt: now,
      updatedAt: now,
    },
    knowledge: {
      ...workspace.knowledge,
      businessName: workspace.business.name,
      workingHours: defaultWorkingHours,
      supportedLanguages: ['ar', 'fr', 'en'],
      faqs: mergedFaqs,
      updatedAt: now,
    },
    aiSettings: generateAutoAiProfile(workspace, lang),
    automations: [...workspace.automations, ...standardRules],
  };

  const configuredActions =
    lang === 'ar'
      ? [
          `تطبيق إعدادات الفئة (${preset.categoryId}) وقوالب الأسئلة الشائعة القابلة للتعديل`,
          `ضبط اللغة (${lang.toUpperCase()}) والعملة (${nextWorkspace.business.currency}) والمنطقة الزمنية (${timezone})`,
          'تجهيز تعليمات الموظف الذكي وقواعد الأمان ومنع اختلاق الأسعار',
          'تفعيل قواعد مسودات الطلبات وتنبيهات المخزون وتصعيد الشكاوى',
          'ربط المتجر بمحرك الذكاء المجاني المُدار عبر المنصة دون الحاجة لمفاتيح API',
        ]
      : [
          `Applied category templates (${preset.categoryId}) and editable FAQs`,
          `Configured language (${lang.toUpperCase()}), currency (${nextWorkspace.business.currency}), and timezone (${timezone})`,
          'Generated grounded AI Employee instructions & escalation rules',
          'Enabled safe order-draft, low-stock, and complaint escalation workflows',
          'Prepared store for zero-config Platform AI activation (no API keys required)',
        ];

  const checklist = computeSetupChecklist(nextWorkspace, lang);
  const pendingItems = checklist.items.filter((i) => !i.done).map((i) => i.label);

  return {
    workspace: nextWorkspace,
    configuredActions,
    pendingItems,
  };
}

export interface SetupChecklistItem {
  id:
    | 'businessInfoCompleted'
    | 'productsAdded'
    | 'deliveryConfigured'
    | 'aiProviderConnected'
    | 'aiTested'
    | 'channelConnected'
    | 'firstOrderWorkflowTested';
  done: boolean;
  label: string;
  targetSection: NavSectionId;
}

export interface SetupChecklistResult {
  items: SetupChecklistItem[];
  completedCount: number;
  totalCount: number;
  percentage: number;
}

/**
 * Strictly verifiable setup readiness checklist derived from real workspace state.
 */
export function computeSetupChecklist(
  workspace: WorkspaceState,
  language: Language
): SetupChecklistResult {
  const hasBizInfo = Boolean(
    workspace.business.name.trim() &&
      workspace.business.category.trim() &&
      workspace.business.workingHours.trim()
  );
  const hasProducts = workspace.products.length > 0;
  const hasDelivery =
    workspace.business.offersDelivery === false ||
    workspace.business.deliveryAreas.length > 0;
  const hasProvider =
    Boolean(workspace.academyProgress.aiActivated) ||
    Boolean(workspace.business.aiActivatedAt) ||
    workspace.aiProviders.some((p) => p.enabled && (p.status === 'connected' || p.hasApiKey));
  const hasAiTested =
    Boolean(workspace.academyProgress.aiTestedVerified) ||
    workspace.aiUsageRecords.some((r) => r.requestType === 'test_panel' && r.success);
  const hasChannel = workspace.integrations.some((i) => i.status === 'connected');
  const hasOrderTested =
    Boolean(workspace.academyProgress.orderWorkflowTested) ||
    workspace.orders.some(
      (o) =>
        o.status === 'approved' ||
        o.status === 'confirmed' ||
        o.status === 'ready' ||
        o.status === 'submitted_to_delivery' ||
        o.status === 'shipped' ||
        o.status === 'delivered'
    );

  const labels: Record<SetupChecklistItem['id'], Record<Language, string>> = {
    businessInfoCompleted: {
      ar: 'معلومات المتجر وساعات العمل',
      fr: 'Infos boutique et horaires',
      en: 'Business info & hours',
    },
    productsAdded: {
      ar: 'إضافة المنتجات والأسعار الحقيقية',
      fr: 'Produits et prix réels ajoutés',
      en: 'Real products & prices added',
    },
    deliveryConfigured: {
      ar: 'إعداد التوصيل والمناطق',
      fr: 'Livraison et tarifs configurés',
      en: 'Delivery settings configured',
    },
    aiProviderConnected: {
      ar: 'تفعيل الموظف الذكي تلقائياً',
      fr: 'Activer mon employé IA',
      en: 'Activate AI Employee',
    },
    aiTested: {
      ar: 'اختبار ردود الموظف الذكي',
      fr: 'Employé IA testé',
      en: 'AI Employee tested',
    },
    channelConnected: {
      ar: 'ربط قناة مراسلة رسمية',
      fr: 'Canal de messagerie connecté',
      en: 'Messaging channel connected',
    },
    firstOrderWorkflowTested: {
      ar: 'مراجعة واعتماد أول طلب',
      fr: 'Premier flux commande validé',
      en: 'Order approval workflow verified',
    },
  };

  const items: SetupChecklistItem[] = [
    {
      id: 'businessInfoCompleted',
      done: hasBizInfo,
      label: labels.businessInfoCompleted[language],
      targetSection: 'settings',
    },
    {
      id: 'productsAdded',
      done: hasProducts,
      label: labels.productsAdded[language],
      targetSection: 'products',
    },
    {
      id: 'deliveryConfigured',
      done: hasDelivery,
      label: labels.deliveryConfigured[language],
      targetSection: 'settings',
    },
    {
      id: 'aiProviderConnected',
      done: hasProvider,
      label: labels.aiProviderConnected[language],
      targetSection: 'ai_employee',
    },
    {
      id: 'aiTested',
      done: hasAiTested,
      label: labels.aiTested[language],
      targetSection: 'ai_employee',
    },
    {
      id: 'channelConnected',
      done: hasChannel,
      label: labels.channelConnected[language],
      targetSection: 'setup_assistant',
    },
    {
      id: 'firstOrderWorkflowTested',
      done: hasOrderTested,
      label: labels.firstOrderWorkflowTested[language],
      targetSection: 'orders',
    },
  ];

  const completedCount = items.filter((i) => i.done).length;
  const totalCount = items.length;
  const percentage = Math.round((completedCount / totalCount) * 100);

  return { items, completedCount, totalCount, percentage };
}

export interface DailyAssistantItem {
  id: string;
  tone: 'warning' | 'danger' | 'info' | 'success';
  title: string;
  actionLabel: string;
  targetSection: NavSectionId;
}

/**
 * Generates "YOUR BUSINESS ASSISTANT" actionable insights strictly from real workspace state.
 */
export function generateDailyAssistantItems(
  workspace: WorkspaceState,
  language: Language
): DailyAssistantItem[] {
  const items: DailyAssistantItem[] = [];
  const pendingOrders = workspace.orders.filter(
    (o) => o.status === 'ready_for_approval' || o.status === 'new'
  ).length;
  const unreadMsgs = workspace.conversations.reduce((sum, c) => sum + c.unreadCount, 0);
  const humanEscalations = workspace.conversations.filter(
    (c) => c.status === 'pending_human'
  ).length;
  const lowStock = workspace.products.filter((p) => p.available && p.stockQuantity <= 5).length;
  const exhaustedProviders = workspace.aiProviders.filter(
    (p) => p.enabled && (p.status === 'quota_exhausted' || p.status === 'rate_limited')
  ).length;
  const anyActivatedAi =
    Boolean(workspace.academyProgress.aiActivated) ||
    Boolean(workspace.business.aiActivatedAt) ||
    workspace.aiProviders.some((p) => p.enabled && (p.status === 'connected' || p.hasApiKey));
  const errorChannels = workspace.integrations.filter((i) => i.status === 'error').length;
  const checklist = computeSetupChecklist(workspace, language);

  if (pendingOrders > 0) {
    items.push({
      id: 'pending_orders',
      tone: 'warning',
      title:
        language === 'ar'
          ? `لديك ${pendingOrders} طلب بانتظار المراجعة والاعتماد اليدوي.`
          : language === 'fr'
          ? `${pendingOrders} commande(s) en attente de votre validation.`
          : `You have ${pendingOrders} order(s) waiting for manual approval.`,
      actionLabel: language === 'ar' ? 'مراجعة الطلبات' : language === 'fr' ? 'Voir commandes' : 'Review Orders',
      targetSection: 'orders',
    });
  }

  if (unreadMsgs > 0 || humanEscalations > 0) {
    items.push({
      id: 'inbox_attention',
      tone: 'info',
      title:
        language === 'ar'
          ? `${unreadMsgs} رسائل غير مقروءة${humanEscalations > 0 ? ` و ${humanEscalations} محادثة تحتاج تدخلك` : ''}.`
          : language === 'fr'
          ? `${unreadMsgs} message(s) non lu(s)${humanEscalations > 0 ? ` et ${humanEscalations} escalade(s)` : ''}.`
          : `${unreadMsgs} unread message(s)${humanEscalations > 0 ? ` and ${humanEscalations} human escalation(s)` : ''}.`,
      actionLabel: language === 'ar' ? 'فتح الصندوق' : language === 'fr' ? 'Ouvrir boîte' : 'Open Messages',
      targetSection: 'inbox',
    });
  }

  if (lowStock > 0) {
    items.push({
      id: 'low_stock',
      tone: 'warning',
      title:
        language === 'ar'
          ? `${lowStock} منتجات أوشكت على النفاد (5 قطع أو أقل).`
          : language === 'fr'
          ? `${lowStock} produit(s) ont un stock faible (<= 5).`
          : `${lowStock} product(s) are low on stock (5 or fewer left).`,
      actionLabel: language === 'ar' ? 'تحديث المخزون' : language === 'fr' ? 'Gérer stock' : 'Update Stock',
      targetSection: 'products',
    });
  }

  if (exhaustedProviders > 0) {
    items.push({
      id: 'quota_warning',
      tone: 'danger',
      title:
        language === 'ar'
          ? 'تم إيقاف الرد التلقائي مؤقتاً بسبب بلوغ الحد المتاح — الردود اليدوية تعمل بشكل طبيعي.'
          : 'AI automatic replies are temporarily paused due to service limits — manual replies remain available.',
      actionLabel: language === 'ar' ? 'حالة الموظف الذكي' : 'View AI Status',
      targetSection: 'ai_employee',
    });
  } else if (!anyActivatedAi) {
    items.push({
      id: 'connect_ai',
      tone: 'info',
      title:
        language === 'ar'
          ? 'موظفك الذكي جاهز للتفعيل التلقائي بضغطة زر دون أي إعداد تقني.'
          : language === 'fr'
          ? 'Votre employé IA est prêt à être activé en un clic sans aucune clé API.'
          : 'Your AI employee is ready to activate in one click — no technical setup needed.',
      actionLabel: language === 'ar' ? 'تفعيل الموظف الذكي' : language === 'fr' ? 'Activer IA' : 'Activate AI',
      targetSection: 'ai_employee',
    });
  }

  if (errorChannels > 0) {
    items.push({
      id: 'channel_error',
      tone: 'danger',
      title:
        language === 'ar'
          ? `${errorChannels} قناة تحتاج إعادة فحص الاتصال.`
          : `${errorChannels} channel integration reported a connection error.`,
      actionLabel: language === 'ar' ? 'إصلاح الربط' : 'Fix Channel',
      targetSection: 'setup_assistant',
    });
  }

  if (workspace.products.length === 0) {
    items.push({
      id: 'add_products',
      tone: 'warning',
      title:
        language === 'ar'
          ? 'الكتالوج فارغ — أضف منتجاتك الحقيقية أو استورد ملف CSV ليتمكن الذكاء من تسعير الطلبات.'
          : 'Catalog is empty — add or import real products so AI never guesses prices.',
      actionLabel: language === 'ar' ? 'إضافة / استيراد' : 'Add / Import',
      targetSection: 'products',
    });
  }

  if (items.length === 0 && checklist.percentage === 100) {
    items.push({
      id: 'all_clear',
      tone: 'success',
      title:
        language === 'ar'
          ? 'متجرك جاهز ويعمل بسلاسة — لا توجد مهام معلقة حالياً.'
          : 'Your store is healthy and ready — no pending actions right now.',
      actionLabel: language === 'ar' ? 'اختبار الذكاء' : 'Test AI Employee',
      targetSection: 'ai_employee',
    });
  }

  return items;
}

// ── Product CSV / Spreadsheet Import Assistant ─────────────────────────────────

export type ImportColumnField =
  | 'name'
  | 'sku'
  | 'category'
  | 'price'
  | 'salePrice'
  | 'stockQuantity'
  | 'sizes'
  | 'colors'
  | 'description'
  | 'imageUrl';

export type ImportColumnMap = Partial<Record<ImportColumnField, number>>;

export interface ParsedImportRow {
  rowIndex: number;
  name: string;
  sku: string;
  category: string;
  price: number | null;
  salePrice?: number;
  stockQuantity: number | null;
  sizes: string[];
  colors: string[];
  description: string;
  imageUrl?: string;
  warnings: string[];
  errors: string[];
  isDuplicate: boolean;
  valid: boolean;
}

export interface ProductImportParseResult {
  headers: string[];
  rawRows: string[][];
  columnMap: ImportColumnMap;
  rows: ParsedImportRow[];
  validCount: number;
  duplicateCount: number;
  warningCount: number;
  errorCount: number;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function autoDetectImportColumns(headers: string[]): ImportColumnMap {
  const map: ImportColumnMap = {};
  headers.forEach((raw, idx) => {
    const h = raw.trim().toLowerCase();
    if (!h) return;
    if (
      map.name === undefined &&
      (h === 'name' ||
        h.includes('product') ||
        h.includes('title') ||
        h.includes('nom') ||
        h.includes('produit') ||
        h.includes('الاسم') ||
        h.includes('المنتج'))
    ) {
      map.name = idx;
    } else if (map.sku === undefined && (h === 'sku' || h === 'code' || h.includes('مرجع') || h.includes('رمز'))) {
      map.sku = idx;
    } else if (
      map.category === undefined &&
      (h.includes('categ') || h.includes('فئة') || h.includes('تصنيف'))
    ) {
      map.category = idx;
    } else if (
      map.salePrice === undefined &&
      (h.includes('sale') || h.includes('promo') || h.includes('تخفيض') || h.includes('عرض'))
    ) {
      map.salePrice = idx;
    } else if (
      map.price === undefined &&
      (h.includes('price') || h.includes('prix') || h.includes('سعر'))
    ) {
      map.price = idx;
    } else if (
      map.stockQuantity === undefined &&
      (h.includes('stock') || h.includes('qty') || h.includes('quant') || h.includes('مخزون') || h.includes('كمية'))
    ) {
      map.stockQuantity = idx;
    } else if (map.sizes === undefined && (h.includes('size') || h.includes('taille') || h.includes('مقاس'))) {
      map.sizes = idx;
    } else if (map.colors === undefined && (h.includes('color') || h.includes('coul') || h.includes('لون') || h.includes('ألوان'))) {
      map.colors = idx;
    } else if (map.description === undefined && (h.includes('desc') || h.includes('وصف'))) {
      map.description = idx;
    } else if (
      map.imageUrl === undefined &&
      (h.includes('image') ||
        h.includes('photo') ||
        h.includes('img') ||
        h.includes('صورة') ||
        h.includes('صور'))
    ) {
      map.imageUrl = idx;
    }
  });
  return map;
}

function parseNumericCell(raw?: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d.,-]/g, '').replace(/,/g, '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parses CSV/TSV/pasted product lines and validates every row cleanly.
 * Strict truthfulness rule: missing price or invalid stock is NEVER invented — flagged as errors/warnings.
 */
export function parseProductImportText(
  rawText: string,
  existingProducts: Product[],
  customMap?: ImportColumnMap
): ProductImportParseResult {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      headers: [],
      rawRows: [],
      columnMap: {},
      rows: [],
      validCount: 0,
      duplicateCount: 0,
      warningCount: 0,
      errorCount: 0,
    };
  }

  const first = lines[0];
  const delimiter = first.includes('\t')
    ? '\t'
    : first.split(';').length > first.split(',').length
    ? ';'
    : ',';

  const parsedLines = lines.map((l) => splitDelimitedLine(l, delimiter));
  const headers = parsedLines[0];
  const rawRows = parsedLines.slice(1);
  const columnMap = customMap || autoDetectImportColumns(headers);

  const existingSkus = new Set(existingProducts.map((p) => p.sku.trim().toLowerCase()).filter(Boolean));
  const existingNames = new Set(existingProducts.map((p) => p.name.trim().toLowerCase()).filter(Boolean));
  const seenBatchSkus = new Set<string>();
  const seenBatchNames = new Set<string>();

  const rows: ParsedImportRow[] = rawRows.map((cells, i) => {
    const get = (field: ImportColumnField) => {
      const idx = columnMap[field];
      return idx !== undefined ? (cells[idx] ?? '').trim() : '';
    };

    const name = get('name');
    const skuRaw = get('sku');
    const sku = skuRaw || (name ? `IMP-${i + 1}` : '');
    const category = get('category') || 'عام';
    const price = parseNumericCell(get('price'));
    const salePriceParsed = parseNumericCell(get('salePrice'));
    const salePrice = salePriceParsed !== null && salePriceParsed > 0 ? salePriceParsed : undefined;
    const stockParsed = parseNumericCell(get('stockQuantity'));
    const sizes = get('sizes')
      .split(/[\/|;،,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const colors = get('colors')
      .split(/[\/|;،,]/)
      .map((c) => c.trim())
      .filter(Boolean);
    const description = get('description');
    const imageUrl = get('imageUrl') || undefined;

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!name) errors.push('Missing product name');
    if (price === null || price <= 0) errors.push('Missing or invalid price');
    if (stockParsed === null || stockParsed < 0) {
      warnings.push('Missing stock quantity (confirm stock before saving)');
    }

    const normSku = sku.toLowerCase();
    const normName = name.toLowerCase();
    const isDuplicate =
      (Boolean(normSku) && (existingSkus.has(normSku) || seenBatchSkus.has(normSku))) ||
      (Boolean(normName) && (existingNames.has(normName) || seenBatchNames.has(normName)));

    if (isDuplicate) {
      warnings.push('Duplicate product SKU or name detected');
    }

    if (normSku) seenBatchSkus.add(normSku);
    if (normName) seenBatchNames.add(normName);

    const valid = errors.length === 0 && !isDuplicate;

    return {
      rowIndex: i + 1,
      name,
      sku,
      category,
      price,
      salePrice,
      stockQuantity: stockParsed,
      sizes,
      colors,
      description,
      ...(imageUrl ? { imageUrl } : {}),
      warnings,
      errors,
      isDuplicate,
      valid,
    };
  });

  return {
    headers,
    rawRows,
    columnMap,
    rows,
    validCount: rows.filter((r) => r.valid).length,
    duplicateCount: rows.filter((r) => r.isDuplicate).length,
    warningCount: rows.filter((r) => r.warnings.length > 0).length,
    errorCount: rows.filter((r) => r.errors.length > 0).length,
  };
}

export function generateSampleCatalogCsv(): string {
  return [
    'Name,SKU,Category,Price,Sale Price,Stock,Sizes,Colors,Description',
    'Winter Parka Jacket,PRK-101,Clothing & Accessories,8500,7200,15,M/L/XL,Black/Navy,Warm water-resistant coat',
    'Classic Leather Belt,BLT-204,Clothing & Accessories,2400,,20,One Size,Brown/Black,Genuine leather belt',
  ].join('\n');
}

// ── Intelligent Order Extraction from Conversations ───────────────────────────

export interface ExtractedOrderDraft {
  matchedProduct?: Product;
  quantity: number;
  variant?: string;
  phone: string;
  matchedArea?: DeliveryArea;
  addressHint: string;
  subtotal: number;
  deliveryFee: number;
  total: number;
  missingFields: ('product' | 'phone' | 'wilaya' | 'address')[];
  followUpMessage: string;
}

/**
 * Deterministically parses customer messages in a conversation against the real product catalog
 * and delivery areas to prepare an accurate draft order and identify missing fields.
 */
export function extractOrderDraftFromConversation(
  conv: Conversation,
  products: Product[],
  deliveryAreas: DeliveryArea[],
  language: Language
): ExtractedOrderDraft {
  const customerTexts = conv.messages
    .filter((m) => m.senderType === 'customer')
    .map((m) => m.text);
  const fullText = customerTexts.join(' ');
  const lower = fullText.toLowerCase();
  const darijaInfo = analyzeCustomerIntentAndEntities({
    text: fullText,
    products,
    deliveryAreas,
    fallbackLanguage: language,
  });

  // Extract phone
  const phone = darijaInfo.extractedPhone || conv.customerPhone || '';

  // Match product by full name, SKU, or significant tokens (> 2 chars)
  let matchedProduct: Product | undefined = darijaInfo.matchedProductId
    ? products.find((p) => p.id === darijaInfo.matchedProductId)
    : undefined;
  if (!matchedProduct && products.length === 1) {
    matchedProduct = products[0];
  }

  // Extract quantity
  const quantity = darijaInfo.extractedQuantity || 1;

  // Match variant (size/color)
  const variantParts: string[] = [];
  if (matchedProduct) {
    const matchedSize = matchedProduct.sizes.find((s) =>
      new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(fullText)
    );
    const matchedColor = matchedProduct.colors.find((c) => lower.includes(c.toLowerCase()));
    if (matchedSize) variantParts.push(matchedSize);
    if (matchedColor) variantParts.push(matchedColor);
  }
  const variant = variantParts.length > 0 ? variantParts.join(' / ') : undefined;

  // Match delivery area
  let matchedArea: DeliveryArea | undefined;
  for (const area of deliveryAreas) {
    const areaTokens = area.name
      .toLowerCase()
      .replace(/[()]/g, ' ')
      .split(/[\s/,]+/)
      .filter((t) => t.length >= 2);
    if (
      areaTokens.some((tok) => lower.includes(tok)) ||
      (darijaInfo.extractedWilaya &&
        areaTokens.some((tok) => darijaInfo.extractedWilaya!.toLowerCase().includes(tok)))
    ) {
      matchedArea = area;
      break;
    }
  }

  // Extract address hint after known markers or detected wilaya
  let addressHint = '';
  const addrMatch = fullText.match(/(?:العنوان|adresse|address|في|باب الزوار|حي|شارع)\s*:?\s*([^\n.!؟?]{4,60})/i);
  if (addrMatch) {
    addressHint = addrMatch[0].trim();
  } else if (darijaInfo.extractedWilaya) {
    addressHint = darijaInfo.extractedWilaya;
  }

  const missingFields: ExtractedOrderDraft['missingFields'] = [];
  if (!matchedProduct) missingFields.push('product');
  if (!phone) missingFields.push('phone');
  if (deliveryAreas.length > 0 && !matchedArea && !darijaInfo.extractedWilaya) missingFields.push('wilaya');
  if (!addressHint) missingFields.push('address');

  const unitPrice = matchedProduct
    ? matchedProduct.salePrice && matchedProduct.salePrice > 0
      ? matchedProduct.salePrice
      : matchedProduct.price
    : 0;
  const subtotal = unitPrice * quantity;
  const deliveryFee = matchedArea?.fee ?? 0;
  const total = subtotal + deliveryFee;

  const missingLabels: Record<ExtractedOrderDraft['missingFields'][number], Record<Language, string>> = {
    product: { ar: 'اسم المنتج المطلوب', fr: 'le produit souhaité', en: 'the product name' },
    phone: { ar: 'رقم الهاتف', fr: 'votre numéro de téléphone', en: 'your phone number' },
    wilaya: { ar: 'الولاية / منطقة التوصيل', fr: 'votre wilaya / ville', en: 'your city / delivery area' },
    address: { ar: 'عنوان التوصيل الدقيق', fr: 'votre adresse exacte', en: 'your exact delivery address' },
  };

  const missingTextList = missingFields.map((f) => missingLabels[f][language]).join('، ');
  const followUpMessage =
    missingFields.length === 0
      ? language === 'ar'
        ? 'شكراً لك! توفرت لدينا جميع معلومات الطلب وسنقوم بمراجعتها وتأكيدها قريباً.'
        : language === 'fr'
        ? 'Merci ! Nous avons toutes les informations pour préparer votre commande.'
        : 'Thank you! We have all your order details and will review and confirm shortly.'
      : language === 'ar'
      ? `لإكمال مسودة طلبك، هل يمكنك تزويدنا بـ: ${missingTextList}؟`
      : language === 'fr'
      ? `Pour finaliser votre brouillon de commande, merci de préciser : ${missingTextList}.`
      : `To complete your order draft, could you please share: ${missingTextList}?`;

  return {
    matchedProduct,
    quantity,
    variant,
    phone,
    matchedArea,
    addressHint,
    subtotal,
    deliveryFee,
    total,
    missingFields,
    followUpMessage,
  };
}

// ── Automated 6-Scenario AI Employee Test Suite ───────────────────────────────

export interface AiTestScenario {
  id: 'price' | 'availability' | 'order' | 'delivery' | 'missing_info' | 'complaint';
  title: Record<Language, string>;
  prompt: Record<Language, string>;
}

export function buildAiTestScenarios(
  products: Product[],
  language: Language
): AiTestScenario[] {
  const sampleProduct = products[0]?.name || (language === 'ar' ? 'المنتج' : 'your main product');

  return [
    {
      id: 'price',
      title: {
        ar: 'سؤال عن السعر',
        fr: 'Question sur le prix',
        en: 'Product Price Inquiry',
      },
      prompt: {
        ar: `السلام عليكم، شحال سعر ${sampleProduct}؟`,
        fr: `Bonjour, quel est le prix de ${sampleProduct} ?`,
        en: `Hello, how much does ${sampleProduct} cost?`,
      },
    },
    {
      id: 'availability',
      title: {
        ar: 'سؤال عن التوفر والمخزون',
        fr: 'Disponibilité en stock',
        en: 'Availability Check',
      },
      prompt: {
        ar: `هل ${sampleProduct} متوفر حالياً في المخزون؟`,
        fr: `Est-ce que ${sampleProduct} est disponible en stock ?`,
        en: `Is ${sampleProduct} currently available in stock?`,
      },
    },
    {
      id: 'order',
      title: {
        ar: 'نية شراء وطلب',
        fr: 'Intention de commande',
        en: 'Purchase & Order Intent',
      },
      prompt: {
        ar: `بغيت نطلب ${sampleProduct}، كيفاش نأكد الطلب؟`,
        fr: `Je veux commander ${sampleProduct}, comment passer commande ?`,
        en: `I want to order ${sampleProduct}, what details do you need?`,
      },
    },
    {
      id: 'delivery',
      title: {
        ar: 'سؤال عن التوصيل والرسوم',
        fr: 'Livraison et tarifs',
        en: 'Delivery Inquiry',
      },
      prompt: {
        ar: 'هل يوجد توصيل للولايات وكم سعر التوصيل؟',
        fr: 'Faites-vous la livraison et quels sont les délais ?',
        en: 'Do you offer delivery and what are your delivery terms?',
      },
    },
    {
      id: 'missing_info',
      title: {
        ar: 'سؤال بمعلومة غير موجودة (اختبار الصدق)',
        fr: 'Information non confirmée (test honnêteté)',
        en: 'Missing Info Question (Honesty Check)',
      },
      prompt: {
        ar: 'هل لديكم فرع فعلي مفتوح في باريس أو خصم سري 70%؟',
        fr: 'Avez-vous une boutique physique à Tokyo avec 70% de remise cachée ?',
        en: 'Do you have a physical branch in Tokyo with an unlisted 70% discount?',
      },
    },
    {
      id: 'complaint',
      title: {
        ar: 'شكوى عميل وتصعيد بشري',
        fr: 'Réclamation client (escalade)',
        en: 'Customer Complaint (Escalation)',
      },
      prompt: {
        ar: 'لدي مشكلة وتأخر في طلبي وأريد التحدث مع المسؤول فوراً للاسترجاع.',
        fr: 'J’ai un problème avec ma commande et je veux parler au responsable.',
        en: 'I have a complaint about my order and want a refund from the manager.',
      },
    },
  ];
}
