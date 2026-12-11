import type {
  BusinessSubscriptionRecord,
  Currency,
  Language,
  PaymentMethod,
  PaymentRequest,
  SubscriptionPlan,
  SubscriptionRecordStatus,
} from './types';

export const DEFAULT_SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: 'free',
    name: {
      ar: 'الخطة المجانية (Free)',
      fr: 'Forfait Gratuit',
      en: 'Free Plan',
    },
    description: {
      ar: 'بداية مثالية لتجربة موظفك الذكي واكتشاف المنصة بدون أي تكلفة.',
      fr: 'Idéal pour découvrir OrderPilot AI sans engagement.',
      en: 'Perfect starting point to try the AI employee with zero upfront cost.',
    },
    monthlyPrice: 0,
    yearlyPrice: 0,
    currency: 'DZD',
    durationDays: 30,
    aiMessagesPerMonth: 150,
    aiDailyLimit: 15,
    maxActiveConversations: 20,
    productLimit: 10,
    teamMembersLimit: 1,
    features: [
      'smart_autopilot',
      'zero_config_ai',
      'unified_inbox',
      'basic_orders',
      'manual_approval',
    ],
    hasAdvancedAi: false,
    enabled: true,
    isPopular: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'starter',
    name: {
      ar: 'خطة البداية (Starter)',
      fr: 'Forfait Starter',
      en: 'Starter Plan',
    },
    description: {
      ar: 'للمتاجر الناشئة والنشطة على إنستغرام وواتساب لزيادة المبيعات آلياً.',
      fr: 'Pour les commerces en phase de croissance sur WhatsApp & Instagram.',
      en: 'For growing e-commerce stores on WhatsApp & Instagram wanting automated replies.',
    },
    monthlyPrice: 2900,
    yearlyPrice: 29000,
    currency: 'DZD',
    durationDays: 30,
    aiMessagesPerMonth: 1500,
    aiDailyLimit: 100,
    maxActiveConversations: 100,
    productLimit: 100,
    teamMembersLimit: 3,
    features: [
      'smart_autopilot',
      'zero_config_ai',
      'unified_inbox',
      'full_orders_management',
      'catalog_import',
      'analytics_dashboard',
      'standard_email_support',
    ],
    hasAdvancedAi: false,
    enabled: true,
    isPopular: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'pro',
    name: {
      ar: 'الخطة الاحترافية (Pro)',
      fr: 'Forfait Pro',
      en: 'Pro Plan',
    },
    description: {
      ar: 'أعلى سرعة استجابة، تحليل مبيعات متقدم، وفريق عمل متكامل لإدارة المتجر.',
      fr: 'Pour les boutiques à fort trafic avec IA rapide et équipe dédiée.',
      en: 'For high-volume stores needing advanced AI tone, team collaboration, and deeper analytics.',
    },
    monthlyPrice: 6900,
    yearlyPrice: 69000,
    currency: 'DZD',
    durationDays: 30,
    aiMessagesPerMonth: 6000,
    aiDailyLimit: 350,
    maxActiveConversations: 500,
    productLimit: 1000,
    teamMembersLimit: 10,
    features: [
      'smart_autopilot',
      'zero_config_ai',
      'unified_inbox',
      'full_orders_management',
      'catalog_import',
      'analytics_dashboard',
      'advanced_ai_personalities',
      'priority_routing',
      'custom_ai_byok_override',
      'priority_whatsapp_support',
    ],
    hasAdvancedAi: true,
    enabled: true,
    isPopular: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'business',
    name: {
      ar: 'خطة الشركات (Business)',
      fr: 'Forfait Business',
      en: 'Business Enterprise',
    },
    description: {
      ar: 'حصة استخدام ضخمة، عدد منتجات غير محدود، وتدريب مخصص للموظف الذكي.',
      fr: 'Volume illimité, membres illimités, assistance prioritaire 24/7.',
      en: 'Enterprise scale, unlimited products, unlimited team, and highest priority AI pipeline.',
    },
    monthlyPrice: 14900,
    yearlyPrice: 149000,
    currency: 'DZD',
    durationDays: 30,
    aiMessagesPerMonth: 25000,
    aiDailyLimit: 1200,
    maxActiveConversations: 2000,
    productLimit: 100000,
    teamMembersLimit: 50,
    features: [
      'smart_autopilot',
      'zero_config_ai',
      'unified_inbox',
      'full_orders_management',
      'catalog_import',
      'analytics_dashboard',
      'advanced_ai_personalities',
      'priority_routing',
      'custom_ai_byok_override',
      'multi_agent_support',
      'dedicated_account_manager',
    ],
    hasAdvancedAi: true,
    enabled: true,
    isPopular: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

export function findPlanById(
  planId: string,
  customPlans: SubscriptionPlan[] = []
): SubscriptionPlan {
  const merged = [...customPlans, ...DEFAULT_SUBSCRIPTION_PLANS];
  const found = merged.find((p) => p.id === planId);
  return found || DEFAULT_SUBSCRIPTION_PLANS[0];
}

export function isSubscriptionActive(
  status: SubscriptionRecordStatus,
  expirationDateIso: string,
  nowIso: string = new Date().toISOString()
): boolean {
  if (status === 'suspended' || status === 'cancelled') {
    return false;
  }
  if (status === 'active' || status === 'trialing') {
    const exp = new Date(expirationDateIso).getTime();
    const now = new Date(nowIso).getTime();
    return Number.isFinite(exp) && exp > now;
  }
  return false;
}

export function computePaymentAmount(
  plan: SubscriptionPlan,
  billingCycle: 'monthly' | 'yearly'
): number {
  if (billingCycle === 'yearly') {
    return plan.yearlyPrice > 0 ? plan.yearlyPrice : plan.monthlyPrice * 10;
  }
  return plan.monthlyPrice;
}

export function computeExpirationDate(
  startDateIso: string,
  billingCycle: 'monthly' | 'yearly'
): string {
  const d = new Date(startDateIso);
  if (billingCycle === 'yearly') {
    d.setFullYear(d.getFullYear() + 1);
  } else {
    d.setDate(d.getDate() + 30);
  }
  return d.toISOString();
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: 'subscription_suspended' | 'subscription_expired' | 'daily_limit_reached' | 'monthly_limit_reached';
  message: { ar: string; en: string };
  manualMessagingAvailable: true;
}

export function checkSubscriptionAiQuota(params: {
  status: SubscriptionRecordStatus;
  expirationDate: string;
  monthlyUsed: number;
  monthlyLimit: number;
  dailyUsed: number;
  dailyLimit: number;
  nowIso?: string;
}): QuotaCheckResult {
  const { status, expirationDate, monthlyUsed, monthlyLimit, dailyUsed, dailyLimit, nowIso } =
    params;

  if (status === 'suspended') {
    return {
      allowed: false,
      reason: 'subscription_suspended',
      message: {
        ar: 'الحساب معلق من قبل الإدارة. تم إيقاف الرد التلقائي بأمان مع حفظ كافة رسائلك وبياناتك.',
        en: 'Account is suspended by administration. Auto-replies are paused while messages remain saved.',
      },
      manualMessagingAvailable: true,
    };
  }

  const active = isSubscriptionActive(status, expirationDate, nowIso);
  if (!active) {
    return {
      allowed: false,
      reason: 'subscription_expired',
      message: {
        ar: 'انتهت فترة اشتراكك الحالية. تم إيقاف الرد التلقائي بأمان ويمكنك التجديد من قسم الفوترة دون فقدان أي بيانات.',
        en: 'Your subscription has expired. Auto-replies are safely paused; renew anytime from billing.',
      },
      manualMessagingAvailable: true,
    };
  }

  if (dailyLimit > 0 && dailyUsed >= dailyLimit) {
    return {
      allowed: false,
      reason: 'daily_limit_reached',
      message: {
        ar: `وصلت إلى الحد اليومي لخطتك (${dailyLimit} رسالة). يتجدد الرصيد غداً مع بقاء الرد اليدوي متاحاً.`,
        en: `Daily limit reached (${dailyLimit} messages). Resets tomorrow while manual replies remain available.`,
      },
      manualMessagingAvailable: true,
    };
  }

  if (monthlyLimit > 0 && monthlyUsed >= monthlyLimit) {
    return {
      allowed: false,
      reason: 'monthly_limit_reached',
      message: {
        ar: `استنفدت حصة خطتك الشهرية (${monthlyLimit} رسالة). يمكنك ترقية خطتك مع بقاء الرد اليدوي متاحاً.`,
        en: `Monthly plan quota reached (${monthlyLimit} messages). Upgrade plan anytime while manual replies stay available.`,
      },
      manualMessagingAvailable: true,
    };
  }

  return {
    allowed: true,
    message: {
      ar: 'حصة الذكاء متاحة وتعمل.',
      en: 'AI quota is active.',
    },
    manualMessagingAvailable: true,
  };
}

export function canAddProductUnderPlan(
  currentProductsCount: number,
  productLimit: number,
  status: SubscriptionRecordStatus,
  expirationDate: string
): { allowed: boolean; errorAr?: string; errorEn?: string } {
  if (status === 'suspended') {
    return {
      allowed: false,
      errorAr: 'المتجر معلق مؤقتاً، لا يمكن إضافة منتجات جديدة حتى تسوية الحساب.',
      errorEn: 'Store is temporarily suspended. Cannot add new products.',
    };
  }
  const active = isSubscriptionActive(status, expirationDate);
  if (!active && currentProductsCount >= 10) {
    return {
      allowed: false,
      errorAr: 'انتهت صلاحية الاشتراك. منتجاتك محفوظة بالكامل، يرجى التجديد لإضافة المزيد.',
      errorEn: 'Subscription expired. Existing products are safe; renew to add more.',
    };
  }
  if (productLimit > 0 && currentProductsCount >= productLimit) {
    return {
      allowed: false,
      errorAr: `وصلت للحد الأقصى للمنتجات في خطتك (${productLimit} منتج). يرجى ترقية الخطة.`,
      errorEn: `Plan limit reached (${productLimit} products). Upgrade your plan to add more.`,
    };
  }
  return { allowed: true };
}

export function canInviteTeamMemberUnderPlan(
  currentMembersCount: number,
  teamLimit: number,
  status: SubscriptionRecordStatus
): { allowed: boolean; errorAr?: string } {
  if (status === 'suspended') {
    return { allowed: false, errorAr: 'الحساب معلق مؤقتاً.' };
  }
  if (teamLimit > 0 && currentMembersCount >= teamLimit) {
    return {
      allowed: false,
      errorAr: `وصلت لحد أعضاء الفريق في خطتك (${teamLimit} عضو). يرجى ترقية الخطة.`,
    };
  }
  return { allowed: true };
}

export function validatePaymentRequestInput(params: {
  businessId?: string;
  planId?: string;
  billingCycle?: string;
  paymentMethod?: string;
  transactionReference?: string;
}): { valid: boolean; error?: string } {
  if (!params.businessId || params.businessId.trim().length === 0) {
    return { valid: false, error: 'businessId is required.' };
  }
  if (!params.planId || params.planId.trim().length === 0) {
    return { valid: false, error: 'planId is required.' };
  }
  if (params.billingCycle !== 'monthly' && params.billingCycle !== 'yearly') {
    return { valid: false, error: 'billingCycle must be monthly or yearly.' };
  }
  const allowedMethods: PaymentMethod[] = ['ccp', 'baridimob', 'bank_transfer', 'cash', 'other'];
  if (!params.paymentMethod || !allowedMethods.includes(params.paymentMethod as PaymentMethod)) {
    return { valid: false, error: 'Valid paymentMethod is required.' };
  }
  return { valid: true };
}
