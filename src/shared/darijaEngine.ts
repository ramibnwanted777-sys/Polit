import type { DeliveryArea, Language, Product } from '../shared/types';

export type DetectedDialectId =
  | 'darija'
  | 'arabizi'
  | 'arabic_msa'
  | 'french'
  | 'english';

export interface DialectDetectionResult {
  dialect: DetectedDialectId;
  confidence: number;
  signals: string[];
}

export interface DetectedWilayaInfo {
  code: string;
  nameAr: string;
  nameFr: string;
  aliases: string[];
}

export interface CustomerIntentAnalysis {
  dialect: DetectedDialectId;
  confidence: number;
  intent: 'price' | 'availability' | 'order' | 'delivery' | 'complaint' | 'general';
  extractedPhone?: string;
  detectedPhone?: string;
  matchedProductId?: string;
  extractedQuantity: number;
  extractedWilaya?: string;
  detectedWilaya?: DetectedWilayaInfo | null;
  needsClarification: boolean;
  clarificationHint?: string;
}

const ALGERIAN_WILAYAS: DetectedWilayaInfo[] = [
  { code: '16', nameAr: 'الجزائر العاصمة', nameFr: 'Alger', aliases: ['alger', 'algiers', 'الجزائر', 'العاصمة', 'dz16', 'باب الزوار', 'حيدرة', 'بئر مراد رايس'] },
  { code: '31', nameAr: 'وهران', nameFr: 'Oran', aliases: ['oran', 'وهران', 'wahran'] },
  { code: '25', nameAr: 'قسنطينة', nameFr: 'Constantine', aliases: ['constantine', 'قسنطينة', 'qsentina'] },
  { code: '19', nameAr: 'سطيف', nameFr: 'Sétif', aliases: ['setif', 'sétif', 'سطيف', 'stif'] },
  { code: '09', nameAr: 'البليدة', nameFr: 'Blida', aliases: ['blida', 'البليدة'] },
  { code: '06', nameAr: 'بجاية', nameFr: 'Béjaïa', aliases: ['bejaia', 'béjaïa', 'بجاية', 'vgayeth'] },
  { code: '15', nameAr: 'تيزي وزو', nameFr: 'Tizi Ouzou', aliases: ['tizi ouzou', 'tizi', 'تيزي وزو'] },
  { code: '23', nameAr: 'عنابة', nameFr: 'Annaba', aliases: ['annaba', 'عنابة'] },
  { code: '13', nameAr: 'تلمسان', nameFr: 'Tlemcen', aliases: ['tlemcen', 'تلمسان'] },
  { code: '05', nameAr: 'باتنة', nameFr: 'Batna', aliases: ['batna', 'باتنة'] },
  { code: '35', nameAr: 'بومرداس', nameFr: 'Boumerdès', aliases: ['boumerdes', 'boumerdès', 'بومرداس'] },
  { code: '42', nameAr: 'تيبازة', nameFr: 'Tipaza', aliases: ['tipaza', 'تيبازة'] },
];

const ARABIC_DARIJA_MARKERS = [
  'شحال',
  'بشحال',
  'كاين',
  'مكانش',
  'ماكانش',
  'بغيت',
  'نبغي',
  'نحب',
  'نبي',
  'اريد',
  'أريد',
  'خويا',
  'اختي',
  'صحا',
  'بصحتك',
  'بزاف',
  'وقتاش',
  'توصيل',
  'التوصيل',
  'لدار',
  'الدار',
  'حاب',
  'حابة',
  'عندي',
  'عندك',
  'عندكم',
  'نكوموندي',
  'كوموند',
  'دزيري',
  'لاباس',
  'واش',
  'برك',
  'غير',
  'هيه',
  'واه',
  'اكدلي',
  'اكدها',
  'كونفيرمي',
  'قونفيرمي',
  'كانفيرمي',
  'كونفيرم',
  'صح',
  'صحيح',
  'راني',
  'راه',
  'راهي',
  'درك',
  'دوك',
  'شكون',
  'وين',
  'كيفاش',
  'علاش',
  'شوية',
  'شويا',
  'مليح',
  'ماشي',
  'ماراهيش',
  'ماتنساش',
  'قولي',
  'اعطيني',
  'عطيني',
  'يعطيك',
  'الصحة',
  'نجيب',
  'نشري',
  'نطلب',
  'ليوم',
  'غدوة',
  'هكذا',
  'هكاك',
  'خلاص',
  'باش',
  'بصح',
];

const ARABIZI_MARKERS = [
  'ch7al',
  'bch7al',
  'chhal',
  'kayan',
  'kayn',
  'makanch',
  'bghit',
  'nbghi',
  'nheb',
  'n7eb',
  'khouya',
  'saha',
  'bezzaf',
  'wa9tach',
  'tawsil',
  'commondi',
  'labas',
  'wach',
  'slm',
  '3andi',
  '3andek',
  '3andkoum',
  '7abba',
  'ih',
  'wah',
  'sah',
  'akid',
  'aked',
  'akedli',
  'konfirmi',
  'kounfirmi',
  'confirmili',
  'machi',
  'manich',
  'rani',
  'rah',
  'chwiya',
  'mlih',
  'kifach',
  '3lach',
  'win',
  'n7ebou',
];

const FRENCH_MARKERS = [
  'bonjour',
  'bonsoir',
  'merci',
  'combien',
  'prix',
  'livraison',
  'disponible',
  'commander',
  'commande',
  'taille',
  'couleur',
  'wilaya',
  'adresse',
  'svp',
  'je veux',
];

export function detectCustomerDialect(rawText: string): DialectDetectionResult {
  const text = (rawText || '').trim();
  if (!text) {
    return { dialect: 'arabic_msa', confidence: 0.5, signals: [] };
  }
  const lower = text.toLowerCase();
  const hasArabicScript = /[\u0600-\u06FF]/.test(text);

  const darijaHits = ARABIC_DARIJA_MARKERS.filter((m) => lower.includes(m));
  if (darijaHits.length > 0) {
    return { dialect: 'darija', confidence: Math.min(0.98, 0.7 + darijaHits.length * 0.08), signals: darijaHits };
  }

  const arabiziHits = ARABIZI_MARKERS.filter((m) => lower.includes(m));
  if (arabiziHits.length > 0 || (!hasArabicScript && /[a-z][379]|[379][a-z]/i.test(lower))) {
    return {
      dialect: 'arabizi',
      confidence: Math.min(0.95, 0.65 + arabiziHits.length * 0.1),
      signals: arabiziHits,
    };
  }

  if (hasArabicScript) {
    return { dialect: 'arabic_msa', confidence: 0.85, signals: ['arabic_script'] };
  }

  const frenchHits = FRENCH_MARKERS.filter((m) => lower.includes(m));
  if (frenchHits.length > 0) {
    return { dialect: 'french', confidence: Math.min(0.95, 0.65 + frenchHits.length * 0.1), signals: frenchHits };
  }

  return { dialect: 'english', confidence: 0.7, signals: [] };
}

function extractPhoneNumber(text: string): string | undefined {
  const compact = text.replace(/[\s.-]+/g, '');
  const dzMatch = compact.match(/(?:\+?213|0)(?:5|6|7)\d{8}/);
  if (dzMatch) return dzMatch[0];
  const genericMatch = compact.match(/\+?\d{9,15}/);
  return genericMatch ? genericMatch[0] : undefined;
}

function extractQuantity(text: string): number {
  const lower = text.toLowerCase();
  const match = lower.match(
    /(?:x|\*|qty|quantity|كمية|الكمية|حبات|حبة|قطع|قطعة|pi[eè]ces?)\s*[:=]?\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:حبات|حبة|قطع|قطعة|pi[eè]ces?|pcs?|7abbat)\b/i
  );
  const raw = match ? Number(match[1] || match[2]) : NaN;
  if (Number.isFinite(raw) && raw >= 1 && raw <= 50) return raw;
  return 1;
}

function matchWilaya(text: string, deliveryAreas: DeliveryArea[] = []): DetectedWilayaInfo | null {
  const lower = text.toLowerCase();
  for (const w of ALGERIAN_WILAYAS) {
    if (w.aliases.some((alias) => lower.includes(alias.toLowerCase()))) {
      return w;
    }
  }
  for (const area of deliveryAreas) {
    const tokens = area.name
      .toLowerCase()
      .replace(/[()]/g, ' ')
      .split(/[\s/,]+/)
      .filter((t) => t.length >= 3);
    if (tokens.some((tok) => lower.includes(tok))) {
      return {
        code: area.id,
        nameAr: area.name,
        nameFr: area.name,
        aliases: tokens,
      };
    }
  }
  return null;
}

export function analyzeCustomerIntentAndEntities(
  input:
    | string
    | {
        text: string;
        products?: Product[];
        deliveryAreas?: DeliveryArea[];
        fallbackLanguage?: Language;
      }
): CustomerIntentAnalysis {
  const params = typeof input === 'string' ? { text: input } : input;
  const text = (params.text || '').trim();
  const lower = text.toLowerCase();
  const dialectRes = detectCustomerDialect(text);
  const phone = extractPhoneNumber(text);
  const quantity = extractQuantity(text);
  const wilayaInfo = matchWilaya(text, params.deliveryAreas);

  let matchedProductId: string | undefined;
  if (params.products && params.products.length > 0) {
    const exactMatch = params.products.find(
      (p) =>
        (p.sku && lower.includes(p.sku.toLowerCase())) ||
        (p.name && lower.includes(p.name.toLowerCase()))
    );
    if (exactMatch) {
      matchedProductId = exactMatch.id;
    } else {
      let bestScore = 0;
      for (const p of params.products) {
        const tokens = `${p.name} ${p.sku}`
          .toLowerCase()
          .split(/[\s\-_/]+/)
          .filter((t) => t.length >= 3);
        const hits = tokens.filter((t) => lower.includes(t)).length;
        if (hits > bestScore) {
          bestScore = hits;
          matchedProductId = p.id;
        }
      }
    }
  }

  let intent: CustomerIntentAnalysis['intent'] = 'general';
  if (/(شكوى|مشكلة|استرجاع|ناقص|مكسور|تالف|complaint|refund|défect|retour|problème)/i.test(lower)) {
    intent = 'complaint';
  } else if (/(بغيت|أريد|طلب|نطلب|نكوموندي|كوموند|commander|order|want to buy|bghit|commondi)/i.test(lower) || phone) {
    intent = 'order';
  } else if (/(شحال|سعر|ثمن|بشحال|combien|prix|price|cost|ch7al|chhal)/i.test(lower)) {
    intent = 'price';
  } else if (/(توصيل|livraison|delivery|wilaya|ولاية|يوصل|الشحن)/i.test(lower)) {
    intent = 'delivery';
  } else if (/(كاين|متوفر|مخزون|disponible|available|stock|kayan|kayn)/i.test(lower)) {
    intent = 'availability';
  }

  const needsClarification = intent === 'order' && (!phone || !wilayaInfo);
  const clarificationHint = needsClarification
    ? !phone && !wilayaInfo
      ? 'Politely ask for the customer phone number and delivery wilaya/city.'
      : !phone
      ? 'Politely ask for the customer phone number to confirm the draft order.'
      : 'Politely ask for the exact delivery wilaya and address.'
    : undefined;

  return {
    dialect: dialectRes.dialect,
    confidence: dialectRes.confidence,
    intent,
    extractedPhone: phone,
    detectedPhone: phone,
    matchedProductId,
    extractedQuantity: quantity,
    extractedWilaya: wilayaInfo?.nameAr || wilayaInfo?.nameFr,
    detectedWilaya: wilayaInfo,
    needsClarification,
    clarificationHint,
  };
}

export function buildDarijaLanguageInstruction(
  dialect: DetectedDialectId | string,
  fallbackLang: Language = 'ar'
): string {
  switch (dialect) {
    case 'darija':
      return 'Customer wrote in Algerian Darija (Arabic script). Reply ONLY in natural, warm, polite Algerian Darija in Arabic script (not Modern Standard Arabic and not French). Keep it short. Never invent facts.';
    case 'arabizi':
      return 'Customer wrote in Algerian Arabizi (Latin letters + numerals). Understand every detail and reply in natural Algerian Darija (Arabic script is fine) or French only if they used French. Keep it short.';
    case 'french':
      return 'Customer wrote in French. Respond naturally in clear, courteous French.';
    case 'english':
      return 'Customer wrote in English. Respond naturally in clear, courteous English.';
    default:
      return `Customer wrote in standard Arabic or unclear language. Reply politely in ${fallbackLang}.`;
  }
}
