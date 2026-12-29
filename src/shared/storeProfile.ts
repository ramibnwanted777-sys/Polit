import type {
  AiSettings,
  AiTone,
  Business,
  BusinessKnowledge,
  Currency,
  DeliveryArea,
  Language,
} from './types';

const VALID_LANGUAGES: Language[] = ['ar', 'fr', 'en'];
const VALID_CURRENCIES: Currency[] = ['DZD', 'EUR', 'USD', 'MAD', 'TND'];
const VALID_TONES: AiTone[] = [
  'professional',
  'friendly',
  'sales_expert',
  'short_direct',
  'formal',
  'sales_oriented',
];

function clamp(value: unknown, maxLength: number): string {
  return String(value ?? '').trim().slice(0, maxLength);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function safeImageUrl(value: unknown): string | undefined {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 155000) return undefined;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    // Invalid URL: omit the field instead of writing unsafe data.
  }
  return undefined;
}

export interface BusinessProfilePatch {
  name: string;
  category: string;
  description: string;
  language: Language;
  currency: Currency;
  onboardingCompleted: boolean;
  onboardingStep: number;
  workingHours: string;
  offersDelivery: boolean;
  deliveryAreas: DeliveryArea[];
  uiMode?: 'simple' | 'advanced';
  logoUrl?: string;
  ownerName: string;
  email: string;
  phone: string;
  country: string;
  wilaya: string;
  city: string;
  address: string;
  returnPolicy: string;
  exchangePolicy: string;
}

/** Mutable business fields only. Never includes id/ownerId or admin-controlled suspension fields. */
export function buildBusinessProfilePatch(business: Business): BusinessProfilePatch {
  const patch: BusinessProfilePatch = {
    name: clamp(business.name, 140) || 'My Store',
    category: clamp(business.category, 80) || 'General Store',
    description: clamp(business.description, 2000),
    language: VALID_LANGUAGES.includes(business.language) ? business.language : 'ar',
    currency: VALID_CURRENCIES.includes(business.currency) ? business.currency : 'DZD',
    onboardingCompleted: Boolean(business.onboardingCompleted),
    onboardingStep: clampNumber(business.onboardingStep, 1, 13, 1),
    workingHours: clamp(business.workingHours, 400),
    offersDelivery: business.offersDelivery !== false,
    deliveryAreas: (Array.isArray(business.deliveryAreas) ? business.deliveryAreas : [])
      .slice(0, 100)
      .map((area, index) => ({
        id: clamp(area?.id, 64) || `area_${index + 1}`,
        name: clamp(area?.name, 80) || `Area ${index + 1}`,
        fee: clampNumber(area?.fee, 0, 1000000, 0),
        estimatedDays: clamp(area?.estimatedDays, 40) || '1-3 days',
      })),
    ownerName: clamp(business.ownerName, 120),
    email: clamp(business.email, 254),
    phone: clamp(business.phone, 40),
    country: clamp(business.country, 80),
    wilaya: clamp(business.wilaya, 80),
    city: clamp(business.city, 80),
    address: clamp(business.address, 300),
    returnPolicy: clamp(business.returnPolicy, 1500),
    exchangePolicy: clamp(business.exchangePolicy, 1500),
  };
  const logoUrl = safeImageUrl(business.logoUrl);
  if (logoUrl) patch.logoUrl = logoUrl;
  if (business.uiMode === 'simple' || business.uiMode === 'advanced') {
    patch.uiMode = business.uiMode;
  }
  return patch;
}

/** Returns the missing essential onboarding fields in a stable order. */
export function validateStoreBasics(
  business: Pick<
    Business,
    'name' | 'ownerName' | 'email' | 'phone' | 'country' | 'wilaya' | 'city' | 'address'
  >
): { ok: boolean; missing: string[] } {
  const checks: Array<[string, string]> = [
    ['name', clamp(business.name, 140)],
    ['ownerName', clamp(business.ownerName, 120)],
    ['email', clamp(business.email, 254)],
    ['phone', clamp(business.phone, 40)],
    ['country', clamp(business.country, 80)],
    ['wilaya', clamp(business.wilaya, 80)],
    ['city', clamp(business.city, 80)],
    ['address', clamp(business.address, 300)],
  ];
  const missing = checks.filter(([, value]) => value.length === 0).map(([key]) => key);
  const emailValue = clamp(business.email, 254);
  if (emailValue && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
    missing.push('emailFormat');
  }
  return { ok: missing.length === 0, missing };
}

export interface KnowledgeDocPayload {
  businessId: string;
  businessName: string;
  description: string;
  contactPhone: string;
  contactEmail: string;
  workingHours: string;
  deliveryPolicy: string;
  returnsPolicy: string;
  refundPolicy: string;
  customInstructions: string;
  supportedLanguages: Language[];
  faqs: Array<{ id: string; question: string; answer: string }>;
}

export function buildKnowledgeDocPayload(knowledge: BusinessKnowledge): KnowledgeDocPayload {
  const rawFaqs = Array.isArray(knowledge.faqs) ? knowledge.faqs : [];
  const faqs = rawFaqs
    .slice(0, 30)
    .map((faq, index) => ({
      id: clamp(faq?.id, 64) || `faq_${index + 1}`,
      question: clamp(faq?.question, 500),
      answer: clamp(faq?.answer, 1000),
    }))
    .filter((faq) => faq.question.length > 0 && faq.answer.length > 0);
  const languages = (Array.isArray(knowledge.supportedLanguages) ? knowledge.supportedLanguages : [])
    .filter((lang): lang is Language => VALID_LANGUAGES.includes(lang))
    .slice(0, 3);
  return {
    businessId: clamp(knowledge.businessId, 128),
    businessName: clamp(knowledge.businessName, 140) || 'My Store',
    description: clamp(knowledge.description, 3000),
    contactPhone: clamp(knowledge.contactPhone, 40),
    contactEmail: clamp(knowledge.contactEmail, 254),
    workingHours: clamp(knowledge.workingHours, 400),
    deliveryPolicy: clamp(knowledge.deliveryPolicy, 1500),
    returnsPolicy: clamp(knowledge.returnsPolicy, 1500),
    refundPolicy: clamp(knowledge.refundPolicy, 1500),
    customInstructions: clamp(knowledge.customInstructions, 2000),
    supportedLanguages: languages.length > 0 ? languages : ['ar', 'fr', 'en'],
    faqs,
  };
}

export interface AiSettingsDocPayload {
  businessId: string;
  enabled: boolean;
  autoReply: boolean;
  suggestedReplies: boolean;
  defaultLanguage: Language;
  autoDetectCustomerLanguage: boolean;
  tone: AiTone;
  maxResponseLength: number;
  welcomeMessage: string;
  businessInstructions: string;
  restrictedSubjects: string;
  escalationRules: string;
  dailyMessageLimit: number;
  maxTurns: number;
  requireHumanApproval: boolean;
  autoConfirmOrders?: boolean;
  autoConfirmMaxQuantity?: number;
  autoConfirmMaxTotal?: number;
  recommendProducts: boolean;
  maxRecommendations: number;
  showProductPrices: boolean;
  showProductImages: boolean;
  hideOutOfStockRecommendations: boolean;
  prioritizePromos: boolean;
}

export function buildAiSettingsDocPayload(settings: AiSettings): AiSettingsDocPayload {
  return {
    businessId: clamp(settings.businessId, 128),
    enabled: Boolean(settings.enabled),
    autoReply: Boolean(settings.autoReply),
    suggestedReplies: settings.suggestedReplies !== false,
    defaultLanguage: VALID_LANGUAGES.includes(settings.defaultLanguage)
      ? settings.defaultLanguage
      : 'ar',
    autoDetectCustomerLanguage: settings.autoDetectCustomerLanguage !== false,
    tone: VALID_TONES.includes(settings.tone) ? settings.tone : 'friendly',
    maxResponseLength: clampNumber(settings.maxResponseLength, 50, 4000, 450),
    welcomeMessage: clamp(settings.welcomeMessage, 1000),
    businessInstructions: clamp(settings.businessInstructions, 2000),
    restrictedSubjects: clamp(settings.restrictedSubjects, 2000),
    escalationRules: clamp(settings.escalationRules, 2000),
    dailyMessageLimit: clampNumber(settings.dailyMessageLimit, 1, 100000, 100),
    maxTurns: clampNumber(settings.maxTurns, 1, 100, 15),
    requireHumanApproval: settings.requireHumanApproval !== false,
    autoConfirmOrders: Boolean(settings.autoConfirmOrders),
    autoConfirmMaxQuantity: clampNumber(settings.autoConfirmMaxQuantity, 1, 1000, 10),
    autoConfirmMaxTotal: clampNumber(settings.autoConfirmMaxTotal, 1, 10000000, 50000),
    recommendProducts: settings.recommendProducts !== false,
    maxRecommendations: clampNumber(settings.maxRecommendations, 1, 5, 3),
    showProductPrices: settings.showProductPrices !== false,
    showProductImages: settings.showProductImages !== false,
    hideOutOfStockRecommendations: settings.hideOutOfStockRecommendations !== false,
    prioritizePromos: Boolean(settings.prioritizePromos),
  };
}
