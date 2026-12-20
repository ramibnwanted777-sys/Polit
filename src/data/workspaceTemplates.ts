import type {
  AcademyProgress,
  AiProviderState,
  AiSettings,
  AiUsageRecord,
  AuditLogEntry,
  AutomationRule,
  Business,
  BusinessKnowledge,
  ChannelIntegration,
  Conversation,
  Customer,
  Language,
  NotificationItem,
  Order,
  Product,
  SubscriptionState,
  TeamMember,
  VideoLesson,
} from '../shared/types';

export interface WorkspaceState {
  business: Business;
  products: Product[];
  customers: Customer[];
  conversations: Conversation[];
  orders: Order[];
  automations: AutomationRule[];
  aiSettings: AiSettings;
  aiProviders: AiProviderState[];
  aiUsageRecords: AiUsageRecord[];
  knowledge: BusinessKnowledge;
  integrations: ChannelIntegration[];
  notifications: NotificationItem[];
  teamMembers: TeamMember[];
  auditLogs: AuditLogEntry[];
  academyProgress: AcademyProgress;
  videoLessons: VideoLesson[];
  subscription: SubscriptionState;
}

export const DEFAULT_VIDEO_LESSONS: VideoLesson[] = [
  {
    id: 'les_1',
    category: 'Getting Started',
    title: {
      ar: 'جولة شاملة في لوحة تحكم OrderPilot AI',
      fr: 'Visite complète du tableau de bord OrderPilot AI',
      en: 'Complete Tour of the OrderPilot AI Dashboard',
    },
    duration: '04:00',
    summary: {
      ar: 'تعرّف على مؤشرات الأداء الحقيقية، الإيرادات المسجلة مقابل التقديرية، وتنبيهات المتجر اليومية.',
      fr: 'Découvrez les indicateurs réels, revenus enregistrés vs estimés et alertes boutique.',
      en: 'Learn how real KPIs, recorded vs. estimated revenue, and daily assistant alerts work.',
    },
    videoUrl: '',
  },
  {
    id: 'les_2',
    category: 'Messenger Setup',
    title: {
      ar: 'ربط صفحة فيسبوك مسنجر رسمياً عبر Meta OAuth',
      fr: 'Connecter votre Page Facebook Messenger via Meta OAuth',
      en: 'Connecting Your Official Facebook Messenger Page',
    },
    duration: '05:30',
    summary: {
      ar: 'اربط صفحتك بأمان دون مشاركة كلمة المرور وتحقق من اشتراك Webhook لتصل الرسائل فوراً.',
      fr: 'Connectez votre Page en toute sécurité et vérifiez le Webhook Messenger.',
      en: 'Connect your Facebook Page safely via OAuth and verify live webhook delivery.',
    },
    videoUrl: '',
  },
  {
    id: 'les_3',
    category: 'AI & Darija',
    title: {
      ar: 'إعداد الموظف الذكي وفهم الدارجة الجزائرية والفرنسية',
      fr: 'Configurer l’Employé IA (Darija algérien, Arabe & Français)',
      en: 'Configuring Your AI Employee (Darija, Arabic, French & English)',
    },
    duration: '06:00',
    summary: {
      ar: 'فعّل الذكاء بضغطة زر وتأكد من فهمه للدارجة الجزائرية (شحال، كاين، بغيت) ومنع اختلاق الأسعار.',
      fr: 'Activez l’IA en 1 clic avec compréhension native du Darija et ancrage au catalogue.',
      en: 'Activate AI in one click with native Algerian Darija understanding and strict catalog grounding.',
    },
    videoUrl: '',
  },
  {
    id: 'les_4',
    category: 'Products & Knowledge',
    title: {
      ar: 'إضافة المنتجات الحقيقية واستيراد CSV وقواعد المعرفة',
      fr: 'Gérer le catalogue réel, import CSV et base de connaissances',
      en: 'Building Your Real Product Catalog & Knowledge Base',
    },
    duration: '05:15',
    summary: {
      ar: 'اربط الأسعار والمخزون ومناطق التوصيل الـ 58 ولاية لضمان ردود دقيقة 100%.',
      fr: 'Configurez vos vrais prix, stocks et tarifs de livraison par wilaya.',
      en: 'Enter real prices, inventory counts, and delivery areas so AI answers stay accurate.',
    },
    videoUrl: '',
  },
  {
    id: 'les_5',
    category: 'Orders & Approval',
    title: {
      ar: 'مراجعة مسودات الطلبات واعتمادها يدوياً',
      fr: 'Vérifier et approuver manuellement les brouillons de commandes',
      en: 'Reviewing & Approving Order Drafts Manually',
    },
    duration: '05:00',
    summary: {
      ar: 'كيف يستخرج النظام مسودة الطلب برقم الهاتف والولاية مع بقاء التأكيد والشحن بيدك.',
      fr: 'Extrayez téléphone et wilaya depuis Messenger tout en gardant la validation manuelle.',
      en: 'Draft orders automatically from chats while keeping owner approval mandatory before shipping.',
    },
    videoUrl: '',
  },
  {
    id: 'les_6',
    category: 'Voice & Speed',
    title: {
      ar: 'الإدخال الصوتي والنطق بالذكاء الاصطناعي والرد السريع',
      fr: 'Saisie vocale, synthèse vocale et réponses en streaming rapide',
      en: 'Voice Input, Audio Replies & Streaming Speed',
    },
    duration: '04:20',
    summary: {
      ar: 'سجّل رسائلك الصوتية بالعربية أو الدارجة أو الفرنسية واستمع للردود صوتياً فوراً.',
      fr: 'Dictez vos messages et écoutez les réponses audio instantanément.',
      en: 'Dictate messages with microphone speech-to-text and play AI replies with clear audio.',
    },
    videoUrl: '',
  },
  {
    id: 'les_7',
    category: 'Billing & Activation',
    title: {
      ar: 'الاشتراك اليدوي، رفع وصل الدفع، وتتبع التفعيل (24–48 ساعة)',
      fr: 'Abonnement manuel, preuve de paiement et suivi (24–48h)',
      en: 'Manual Subscription, Payment Proof & Activation Status (24–48h)',
    },
    duration: '04:45',
    summary: {
      ar: 'أرسل وصل الدفع CCP/BaridiMob من لوحة الاشتراكات وتابع حالة المراجعة وتاريخ انتهاء الباقة.',
      fr: 'Soumettez votre justificatif de paiement et suivez l’activation manuelle sous 24–48h.',
      en: 'Submit your transfer proof and track activation review status and renewal dates.',
    },
    videoUrl: '',
  },
  {
    id: 'les_8',
    category: 'Support & Security',
    title: {
      ar: 'التواصل مع الدعم الفني وأمان عزل بيانات المتاجر',
      fr: 'Support client intégré et sécurité multi-tenant',
      en: 'In-App Support Messaging & Store Data Isolation',
    },
    duration: '04:10',
    summary: {
      ar: 'راسل فريق المنصة مباشرة من صفحة الدعم قبل أو بعد التفعيل، وتعرّف على حماية مفاتيح متجرك.',
      fr: 'Contactez le support avant ou après activation et protégez les données de votre boutique.',
      en: 'Message platform support before or after activation and review store security controls.',
    },
    videoUrl: '',
  },
  {
    id: 'les_9',
    category: 'Analytics & Growth',
    title: {
      ar: 'تحليلات المبيعات، نسب التحويل، وتصدير التقارير',
      fr: 'Analytique des ventes, taux de conversion et exports CSV',
      en: 'Sales Analytics, Conversion Funnel & CSV Exports',
    },
    duration: '04:30',
    summary: {
      ar: 'تتبّع أداء متجرك خلال 7 أيام أو 30 يوماً مع فصل واضح بين الإيرادات المؤكدة والتقديرية.',
      fr: 'Suivez vos performances sur 7 ou 30 jours avec distinction revenus confirmés vs estimés.',
      en: 'Analyze 7-day, 30-day, and all-time performance with confirmed vs. estimated revenue clarity.',
    },
    videoUrl: '',
  },
  {
    id: 'les_10',
    category: 'Automation & BYOK',
    title: {
      ar: 'الأتمتة الذكية وربط مزودي الذكاء الاصطناعي الاختياريين',
      fr: 'Automatisations sûres et fournisseurs IA optionnels (BYOK)',
      en: 'Safe Automations & Optional Custom AI Providers',
    },
    duration: '05:10',
    summary: {
      ar: 'أنشئ قواعد أتمتة آمنة وتعلّم متى تستخدم مفتاح Gemini أو OpenRouter أو Groq الخاص بمتجرك.',
      fr: 'Créez des règles automatiques sécurisées et connectez une clé IA personnalisée si besoin.',
      en: 'Build human-gated workflow rules and optionally bring your own encrypted AI API key.',
    },
    videoUrl: '',
  },
];

export function createStarterWorkspace(params?: {
  businessId?: string;
  ownerId?: string;
  ownerEmail?: string;
  businessName?: string;
  category?: string;
  language?: Language;
}): WorkspaceState {
  const now = new Date().toISOString();
  const businessId = params?.businessId || 'pending_store';
  const ownerId = params?.ownerId || '';
  const ownerEmail = params?.ownerEmail || '';
  const language: Language = params?.language || 'ar';
  const businessName =
    params?.businessName ||
    (language === 'ar' ? 'متجري' : language === 'fr' ? 'Ma Boutique' : 'My Store');

  return {
    business: {
      id: businessId,
      ownerId,
      name: businessName,
      category: params?.category || 'Clothing & Accessories',
      description: '',
      language,
      currency: 'DZD',
      onboardingCompleted: false,
      onboardingStep: 1,
      workingHours: '',
      deliveryAreas: [],
      offersDelivery: true,
      createdAt: now,
      updatedAt: now,
    },
    products: [],
    customers: [],
    conversations: [],
    orders: [],
    automations: [],
    aiSettings: {
      businessId,
      enabled: false,
      autoReply: false,
      suggestedReplies: true,
      defaultLanguage: language,
      autoDetectCustomerLanguage: true,
      tone: 'friendly',
      maxResponseLength: 450,
      welcomeMessage: '',
      businessInstructions: '',
      restrictedSubjects:
        language === 'ar'
          ? 'ممنوع اختلاق الأسعار أو المخزون أو العروض غير المسجلة في الكتالوج.'
          : language === 'fr'
          ? 'Ne jamais inventer de prix, stocks ou promotions absents du catalogue.'
          : 'Never invent prices, stock counts, or unrecorded promotions.',
      escalationRules:
        language === 'ar'
          ? 'تصعيد الشكاوى وطلبات الاسترجاع وتعديل الطلبات للمالك فوراً.'
          : language === 'fr'
          ? 'Escalader immédiatement les réclamations et remboursements au propriétaire.'
          : 'Immediately escalate complaints, refunds, and order changes to the owner.',
      dailyMessageLimit: 100,
      maxTurns: 15,
      requireHumanApproval: true,
      recommendProducts: true,
      maxRecommendations: 3,
      showProductPrices: true,
      showProductImages: true,
      hideOutOfStockRecommendations: true,
      prioritizePromos: false,
      updatedAt: now,
    },
    aiProviders: [
      {
        businessId,
        providerId: 'openrouter',
        name: 'OpenRouter Free Models',
        classification: 'free_models',
        enabled: true,
        priorityRole: 'primary',
        selectedModel: 'openrouter/free',
        availableModels: [
          { id: 'openrouter/free', name: 'OpenRouter Official Free Router', isFree: true },
          {
            id: 'meta-llama/llama-3.3-70b-instruct:free',
            name: 'Llama 3.3 70B Instruct (:free)',
            isFree: true,
          },
        ],
        hasApiKey: false,
        status: 'not_configured',
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        dailyRequests: 0,
        monthlyRequests: 0,
        updatedAt: now,
      },
      {
        businessId,
        providerId: 'gemini',
        name: 'Google Gemini API Free Tier',
        classification: 'free_tier',
        enabled: true,
        priorityRole: 'backup',
        selectedModel: 'gemini-4-hydrogen',
        availableModels: [
          { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen (Free Tier)', isFree: true },
          { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite (Free Tier)', isFree: true },
        ],
        hasApiKey: false,
        status: 'not_configured',
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        dailyRequests: 0,
        monthlyRequests: 0,
        updatedAt: now,
      },
      {
        businessId,
        providerId: 'groq',
        name: 'Groq API (Free Tier)',
        classification: 'free_tier',
        enabled: false,
        priorityRole: 'disabled',
        selectedModel: 'llama-3.3-70b-versatile',
        availableModels: [
          { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B Versatile', isFree: true },
        ],
        hasApiKey: false,
        status: 'not_configured',
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        dailyRequests: 0,
        monthlyRequests: 0,
        updatedAt: now,
      },
      {
        businessId,
        providerId: 'deepseek',
        name: 'DeepSeek (Bring Your Own Key)',
        classification: 'free_models',
        enabled: false,
        priorityRole: 'disabled',
        selectedModel: 'deepseek-chat',
        availableModels: [
          { id: 'deepseek-chat', name: 'DeepSeek Chat', isFree: false },
          { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', isFree: false },
        ],
        hasApiKey: false,
        status: 'not_configured',
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        dailyRequests: 0,
        monthlyRequests: 0,
        updatedAt: now,
      },
      {
        businessId,
        providerId: 'ollama',
        name: 'Ollama (Local Self-Hosted)',
        classification: 'local_free',
        enabled: false,
        priorityRole: 'disabled',
        selectedModel: 'llama3.2',
        availableModels: [{ id: 'llama3.2', name: 'Llama 3.2 (Local)', isFree: true }],
        hasApiKey: false,
        endpointUrl: 'http://127.0.0.1:11434',
        status: 'not_configured',
        remainingQuota: 'Local hardware limit',
        rateLimitInfo: 'Local hardware',
        resetTimeInfo: 'Not applicable',
        dailyRequests: 0,
        monthlyRequests: 0,
        updatedAt: now,
      },
    ],
    aiUsageRecords: [],
    knowledge: {
      businessId,
      businessName,
      description: '',
      contactPhone: '',
      contactEmail: ownerEmail,
      workingHours: '',
      deliveryPolicy: '',
      returnsPolicy: '',
      refundPolicy: '',
      customInstructions: '',
      supportedLanguages: ['ar', 'fr', 'en'],
      faqs: [],
      updatedAt: now,
    },
    integrations: [
      {
        businessId,
        channel: 'messenger',
        status: 'disconnected',
        accountName: '',
        webhookVerified: false,
        updatedAt: now,
      },
      {
        businessId,
        channel: 'instagram',
        status: 'disconnected',
        accountName: '',
        webhookVerified: false,
        updatedAt: now,
      },
      {
        businessId,
        channel: 'whatsapp',
        status: 'disconnected',
        accountName: '',
        webhookVerified: false,
        updatedAt: now,
      },
    ],
    notifications: [],
    teamMembers: ownerId
      ? [
          {
            id: `mem_${ownerId}`,
            businessId,
            userId: ownerId,
            displayName: ownerEmail ? ownerEmail.split('@')[0] : 'Owner',
            email: ownerEmail,
            role: 'owner',
            status: 'active',
            createdAt: now,
          },
        ]
      : [],
    auditLogs: [],
    academyProgress: {
      businessId,
      userId: ownerId,
      completedTours: [],
      completedLessons: [],
    },
    videoLessons: DEFAULT_VIDEO_LESSONS,
    subscription: {
      businessId,
      plan: 'free',
      status: 'pending_payment',
      billingEmail: ownerEmail,
      invoices: [],
    },
  };
}
