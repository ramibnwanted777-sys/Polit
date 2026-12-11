import type { DeliveryArea, Language, Product } from './types';

export type DialectCode =
  | 'dz_darija_ar'
  | 'dz_darija_latin'
  | 'ar_msa'
  | 'fr'
  | 'en'
  | 'mixed';

export interface DarijaAnalysisResult {
  dialect: DialectCode;
  responseLanguage: Language;
  normalizedText: string;
  intent:
    | 'price'
    | 'availability'
    | 'delivery'
    | 'order'
    | 'complaint'
    | 'greeting'
    | 'ambiguous'
    | 'general';
  needsClarification: boolean;
  clarificationHint?: string;
  extractedPhone?: string;
  extractedWilaya?: string;
  extractedQuantity?: number;
  matchedProductId?: string;
  matchedProductName?: string;
  keywordsMatched: string[];
}

export const ALGERIA_WILAYAS: { code: string; ar: string; fr: string; aliases: string[] }[] = [
  { code: '01', ar: 'أدرار', fr: 'Adrar', aliases: ['adrar', 'أدرار', 'ادرار'] },
  { code: '02', ar: 'الشلف', fr: 'Chlef', aliases: ['chlef', 'الشلف'] },
  { code: '03', ar: 'الأغواط', fr: 'Laghouat', aliases: ['laghouat', 'الأغواط', 'الاغواط'] },
  { code: '04', ar: 'أم البواقي', fr: 'Oum El Bouaghi', aliases: ['oum el bouaghi', 'oeb', 'أم البواقي', 'ام البواقي'] },
  { code: '05', ar: 'باتنة', fr: 'Batna', aliases: ['batna', 'باتنة'] },
  { code: '06', ar: 'بجاية', fr: 'Bejaia', aliases: ['bejaia', 'béjaïa', 'bgayet', 'بجاية'] },
  { code: '07', ar: 'بسكرة', fr: 'Biskra', aliases: ['biskra', 'بسكرة'] },
  { code: '08', ar: 'بشار', fr: 'Bechar', aliases: ['bechar', 'béchar', 'بشار'] },
  { code: '09', ar: 'البليدة', fr: 'Blida', aliases: ['blida', 'البليدة', 'بليدة'] },
  { code: '10', ar: 'البويرة', fr: 'Bouira', aliases: ['bouira', 'البويرة'] },
  { code: '11', ar: 'تمنراست', fr: 'Tamanrasset', aliases: ['tamanrasset', 'تمنراست'] },
  { code: '12', ar: 'تبسة', fr: 'Tebessa', aliases: ['tebessa', 'tébessa', 'تبسة'] },
  { code: '13', ar: 'تلمسان', fr: 'Tlemcen', aliases: ['tlemcen', 'تلمسان'] },
  { code: '14', ar: 'تيارت', fr: 'Tiaret', aliases: ['tiaret', 'تيارت'] },
  { code: '15', ar: 'تيزي وزو', fr: 'Tizi Ouzou', aliases: ['tizi ouzou', 'tizi', 'تيزي وزو'] },
  { code: '16', ar: 'الجزائر العاصمة', fr: 'Alger', aliases: ['alger', 'algiers', 'dzayer', 'الجزائر', 'العاصمة', 'الجزائر العاصمة', 'دزاير'] },
  { code: '17', ar: 'الجلفة', fr: 'Djelfa', aliases: ['djelfa', 'الجلفة'] },
  { code: '18', ar: 'جيجل', fr: 'Jijel', aliases: ['jijel', 'جيجل'] },
  { code: '19', ar: 'سطيف', fr: 'Setif', aliases: ['setif', 'sétif', 'سطيف'] },
  { code: '20', ar: 'سعيدة', fr: 'Saida', aliases: ['saida', 'saïda', 'سعيدة'] },
  { code: '21', ar: 'سكيكدة', fr: 'Skikda', aliases: ['skikda', 'سكيكدة'] },
  { code: '22', ar: 'سيدي بلعباس', fr: 'Sidi Bel Abbes', aliases: ['sidi bel abbes', 'sba', 'سيدي بلعباس'] },
  { code: '23', ar: 'عنابة', fr: 'Annaba', aliases: ['annaba', 'عنابة'] },
  { code: '24', ar: 'قالمة', fr: 'Guelma', aliases: ['guelma', 'قالمة'] },
  { code: '25', ar: 'قسنطينة', fr: 'Constantine', aliases: ['constantine', 'قسنطينة'] },
  { code: '26', ar: 'المدية', fr: 'Medea', aliases: ['medea', 'médéa', 'المدية'] },
  { code: '27', ar: 'مستغانم', fr: 'Mostaganem', aliases: ['mostaganem', 'مستغانم'] },
  { code: '28', ar: 'المسيلة', fr: 'Msila', aliases: ['msila', "m'sila", 'المسيلة'] },
  { code: '29', ar: 'معسكر', fr: 'Mascara', aliases: ['mascara', 'معسكر'] },
  { code: '30', ar: 'ورقلة', fr: 'Ouargla', aliases: ['ouargla', 'ورقلة'] },
  { code: '31', ar: 'وهران', fr: 'Oran', aliases: ['oran', 'wahran', 'وهران'] },
  { code: '32', ar: 'البيض', fr: 'El Bayadh', aliases: ['el bayadh', 'البيض'] },
  { code: '33', ar: 'إليزي', fr: 'Illizi', aliases: ['illizi', 'إليزي'] },
  { code: '34', ar: 'برج بوعريريج', fr: 'Bordj Bou Arreridj', aliases: ['bordj bou arreridj', 'bba', 'برج بوعريريج'] },
  { code: '35', ar: 'بومرداس', fr: 'Boumerdes', aliases: ['boumerdes', 'boumerdès', 'بومرداس'] },
  { code: '36', ar: 'الطارف', fr: 'El Tarf', aliases: ['el tarf', 'الطارف'] },
  { code: '37', ar: 'تندوف', fr: 'Tindouf', aliases: ['tindouf', 'تندوف'] },
  { code: '38', ar: 'تيسمسيلت', fr: 'Tissemsilt', aliases: ['tissemsilt', 'تيسمسيلت'] },
  { code: '39', ar: 'الوادي', fr: 'El Oued', aliases: ['el oued', 'oued souf', 'الوادي'] },
  { code: '40', ar: 'خنشلة', fr: 'Khenchela', aliases: ['khenchela', 'خنشلة'] },
  { code: '41', ar: 'سوق أهراس', fr: 'Souk Ahras', aliases: ['souk ahras', 'سوق أهراس'] },
  { code: '42', ar: 'تيبازة', fr: 'Tipaza', aliases: ['tipaza', 'تيبازة'] },
  { code: '43', ar: 'ميلة', fr: 'Mila', aliases: ['mila', 'ميلة'] },
  { code: '44', ar: 'عين الدفلى', fr: 'Ain Defla', aliases: ['ain defla', 'aïn defla', 'عين الدفلى'] },
  { code: '45', ar: 'النعامة', fr: 'Naama', aliases: ['naama', 'النعامة'] },
  { code: '46', ar: 'عين تموشنت', fr: 'Ain Temouchent', aliases: ['ain temouchent', 'عين تموشنت'] },
  { code: '47', ar: 'غرداية', fr: 'Ghardaia', aliases: ['ghardaia', 'ghardaïa', 'غرداية'] },
  { code: '48', ar: 'غليزان', fr: 'Relizane', aliases: ['relizane', 'غليزان'] },
  { code: '49', ar: 'تيميمون', fr: 'Timimoun', aliases: ['timimoun', 'تيميمون'] },
  { code: '50', ar: 'برج باجي مختار', fr: 'Bordj Badji Mokhtar', aliases: ['bordj badji mokhtar', 'برج باجي مختار'] },
  { code: '51', ar: 'أولاد جلال', fr: 'Ouled Djellal', aliases: ['ouled djellal', 'أولاد جلال'] },
  { code: '52', ar: 'بني عباس', fr: 'Beni Abbes', aliases: ['beni abbes', 'بني عباس'] },
  { code: '53', ar: 'عين صالح', fr: 'In Salah', aliases: ['in salah', 'عين صالح'] },
  { code: '54', ar: 'عين قزام', fr: 'In Guezzam', aliases: ['in guezzam', 'عين قزام'] },
  { code: '55', ar: 'تقرت', fr: 'Touggourt', aliases: ['touggourt', 'تقرت'] },
  { code: '56', ar: 'جانت', fr: 'Djanet', aliases: ['djanet', 'جانت'] },
  { code: '57', ar: 'المغير', fr: 'El Meghaier', aliases: ['el meghaier', 'المغير'] },
  { code: '58', ar: 'المنيعة', fr: 'El Meniaa', aliases: ['el meniaa', 'المنيعة'] },
];

const ARABIZI_REPLACEMENTS: [RegExp, string][] = [
  [/\b(bch7al|bchhal|ch7al|chhal|bkam|kaddach|qaddach|ghali)\b/gi, ' كم السعر '],
  [/\b(wach|wech|kayan|kayen|kayna|makach|makanch|mafi|dispo)\b/gi, ' متوفر '],
  [/\b(nheb|bghit|baghi|nchri|nechri|ncmd|comandi|commandi|ab3atli|abathli)\b/gi, ' أريد طلب '],
  [/\b(twasslou|twassel|tawssil|livraison|livri|livrili|livriw|livr)\b/gi, ' توصيل '],
  [/\b(3andkom|andkom|3endkom|endkom)\b/gi, ' عندكم '],
  [/\b(7aba|7abat|habba|zoudj|zouj|tlata)\b/gi, ' حبة '],
  [/\b(win|wino|fayn|blasa)\b/gi, ' أين '],
  [/\b(salam|slm|saha|labas|labess|wch|cv|merci|rabi yahafdek|baraka allah)\b/gi, ' مرحبا '],
  [/\b(mochkila|mochkil|ghalta|machi mlih|reclamation|raj3o|رجع)\b/gi, ' شكوى '],
];

const DARIJA_AR_TOKENS = [
  'شحال',
  'بشحال',
  'كاين',
  'كاينة',
  'ماكاش',
  'ماكانش',
  'بغيت',
  'باغي',
  'نحب',
  'نشري',
  'توصيل',
  'توصلو',
  'توصلوا',
  'توصّلو',
  'توصي',
  'ابعتلي',
  'ابعثلي',
  'بعتلي',
  'كيفاش',
  'علاه',
  'وين',
  'واش',
  'وش',
  'يعيشك',
  'خويا',
  'ختي',
  'حبة',
  'زوج',
  'دج',
  'دينار',
  'سومة',
  'السومة',
  'مليح',
  'تخلاص',
  'نخلص',
  'عندكم',
];

const DARIJA_LATIN_TOKENS = [
  'wach',
  'wech',
  'ch7al',
  'chhal',
  'bch7al',
  'bchhal',
  'kayan',
  'kayen',
  'kayna',
  'makach',
  'makanch',
  'nheb',
  'bghit',
  'baghi',
  'nchri',
  'nechri',
  'twasslou',
  'twassel',
  '3andkom',
  'andkom',
  'kifach',
  'win',
  'saha',
  'khoya',
  'khti',
  'ya3tik',
  'livrili',
  'comandi',
  'commandi',
  'dz',
  'dzd',
  'wilaya',
];

const FRENCH_MARKERS = [
  'bonjour',
  'bonsoir',
  'salut',
  'combien',
  'prix',
  'disponible',
  'livraison',
  'commander',
  'commande',
  'adresse',
  'téléphone',
  'telephone',
  'merci',
  'je veux',
  'est-ce que',
  'avez-vous',
  'svp',
];

const ENGLISH_MARKERS = [
  'hello',
  'hi',
  'price',
  'how much',
  'available',
  'stock',
  'delivery',
  'shipping',
  'order',
  'buy',
  'address',
  'phone',
  'refund',
  'complaint',
  'thanks',
];

export function normalizeDarijaText(rawText: string): string {
  let normalized = rawText
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .trim();

  for (const [pattern, replacement] of ARABIZI_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement);
  }

  return normalized.replace(/\s+/g, ' ').trim();
}

export function detectCustomerDialect(rawText: string, fallbackLang: Language = 'ar'): {
  dialect: DialectCode;
  responseLanguage: Language;
  matchedSignals: string[];
} {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const hasArabicScript = /[\u0600-\u06FF]/.test(text);
  const hasLatinScript = /[a-zA-Z]/.test(text);

  const matchedDarijaAr = DARIJA_AR_TOKENS.filter((tok) => lower.includes(tok));
  const matchedDarijaLatin = DARIJA_LATIN_TOKENS.filter((tok) =>
    new RegExp(`\\b${tok}\\b`, 'i').test(lower)
  );
  const matchedFr = FRENCH_MARKERS.filter((tok) => lower.includes(tok));
  const matchedEn = ENGLISH_MARKERS.filter((tok) => lower.includes(tok));

  if (matchedDarijaAr.length > 0 && hasLatinScript && matchedFr.length > 0) {
    return {
      dialect: 'mixed',
      responseLanguage: 'ar',
      matchedSignals: [...matchedDarijaAr, ...matchedFr],
    };
  }
  if (matchedDarijaAr.length > 0) {
    return {
      dialect: 'dz_darija_ar',
      responseLanguage: 'ar',
      matchedSignals: matchedDarijaAr,
    };
  }
  if (matchedDarijaLatin.length > 0) {
    return {
      dialect: 'dz_darija_latin',
      responseLanguage: matchedFr.length > 0 ? 'fr' : 'ar',
      matchedSignals: matchedDarijaLatin,
    };
  }
  if (hasArabicScript && hasLatinScript) {
    return {
      dialect: 'mixed',
      responseLanguage: 'ar',
      matchedSignals: [...matchedFr, ...matchedEn],
    };
  }
  if (hasArabicScript) {
    return {
      dialect: 'ar_msa',
      responseLanguage: 'ar',
      matchedSignals: ['arabic_script'],
    };
  }
  if (matchedFr.length >= matchedEn.length && matchedFr.length > 0) {
    return {
      dialect: 'fr',
      responseLanguage: 'fr',
      matchedSignals: matchedFr,
    };
  }
  if (matchedEn.length > 0) {
    return {
      dialect: 'en',
      responseLanguage: 'en',
      matchedSignals: matchedEn,
    };
  }

  return {
    dialect: fallbackLang === 'fr' ? 'fr' : fallbackLang === 'en' ? 'en' : 'ar_msa',
    responseLanguage: fallbackLang,
    matchedSignals: [],
  };
}

export function extractWilayaFromText(rawText: string): string | undefined {
  const lower = rawText.toLowerCase();
  for (const w of ALGERIA_WILAYAS) {
    for (const alias of w.aliases) {
      if (lower.includes(alias.toLowerCase())) {
        return `${w.ar} (${w.code})`;
      }
    }
  }
  const codeMatch = lower.match(/\b(?:wilaya|ولاية|ولايه)\s*(0?[1-9]|[1-4]\d|5[0-8])\b/);
  if (codeMatch) {
    const padded = codeMatch[1].padStart(2, '0');
    const found = ALGERIA_WILAYAS.find((w) => w.code === padded);
    if (found) return `${found.ar} (${found.code})`;
  }
  return undefined;
}

export function analyzeCustomerIntentAndEntities(params: {
  text: string;
  products?: Product[];
  deliveryAreas?: DeliveryArea[];
  fallbackLanguage?: Language;
}): DarijaAnalysisResult {
  const { text, products = [], fallbackLanguage = 'ar' } = params;
  const dialectInfo = detectCustomerDialect(text, fallbackLanguage);
  const normalized = normalizeDarijaText(text);
  const lower = `${text} ${normalized}`.toLowerCase();

  const phoneMatch = text.match(/(?:\+213|00213|0)[567]\d{8}|\+?\d{9,14}/);
  const extractedPhone = phoneMatch ? phoneMatch[0] : undefined;
  const extractedWilaya = extractWilayaFromText(text);

  let extractedQuantity: number | undefined;
  const qtyMatch = lower.match(
    /(?:qty|quantit[yé]|الكمية|عدد|×|x)\s*:?\s*(\d{1,2})|\b([1-9]\d?)\s*(?:حبه|حبة|حبات|قطع|قطعة|pcs|pi[eè]ces|units)/i
  );
  if (qtyMatch) {
    const n = Number(qtyMatch[1] || qtyMatch[2]);
    if (Number.isInteger(n) && n > 0 && n <= 99) extractedQuantity = n;
  } else if (/\b(زوج|zoudj|zouj|deux|اثنين)\b/i.test(lower)) {
    extractedQuantity = 2;
  }

  let matchedProduct: Product | undefined;
  let bestScore = 0;
  for (const p of products) {
    let score = 0;
    if (p.sku && lower.includes(p.sku.toLowerCase())) score += 10;
    if (p.name && lower.includes(p.name.toLowerCase())) score += 10;
    const tokens = p.name
      .toLowerCase()
      .split(/[\s\-_/]+/)
      .filter((t) => t.length >= 3);
    for (const tok of tokens) {
      if (lower.includes(tok)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      matchedProduct = p;
    }
  }

  const isComplaint =
    /(شكوى|مشكله|تأخر|تاخر|استرجاع|المسؤول|نرجع|غلطه|reclamation|réclamation|probl[eè]me|complaint|refund|scam)/i.test(
      lower
    );
  const isOrder =
    Boolean(extractedPhone) ||
    /(طلب|اطلب|بغيت|باغي|نحب|نشري|شري|ابعتلي|ابعثلي|comandi|commandi|commander|order|buy|nheb|bghit|nchri)/i.test(
      lower
    );
  const isDelivery =
    Boolean(extractedWilaya) ||
    /(توصيل|توصل|شحن|ولاية|ولايه|livraison|livri|delivery|shipping|wilaya|frais)/i.test(lower);
  const isPrice =
    /(شحال|بشحال|سعر|السعر|سومة|السومة|ثمن|bch7al|ch7al|chhal|prix|price|cost|combien|how much)/i.test(
      lower
    );
  const isAvailability =
    /(كاين|كاينه|متوفر|المخزون|موجود|ماكاش|ماكانش|kayan|kayen|kayna|dispo|disponible|stock|available)/i.test(
      lower
    );
  const isShortGreetingOnly =
    text.trim().length <= 18 &&
    /(سلام|مرحبا|اهلا|slm|salam|bonjour|salut|hello|hi|cv|labas|wach)/i.test(lower) &&
    !isPrice &&
    !isOrder &&
    !isDelivery &&
    !isAvailability;

  const isVeryAmbiguous =
    !isShortGreetingOnly &&
    !isComplaint &&
    !matchedProduct &&
    products.length > 1 &&
    text.trim().length < 24 &&
    (isPrice || isAvailability || isOrder);

  let intent: DarijaAnalysisResult['intent'] = 'general';
  if (isComplaint) intent = 'complaint';
  else if (isVeryAmbiguous) intent = 'ambiguous';
  else if (isOrder) intent = 'order';
  else if (isPrice) intent = 'price';
  else if (isAvailability) intent = 'availability';
  else if (isDelivery) intent = 'delivery';
  else if (isShortGreetingOnly) intent = 'greeting';

  let clarificationHint: string | undefined;
  if (intent === 'ambiguous') {
    clarificationHint =
      dialectInfo.responseLanguage === 'fr'
        ? 'Précisez gentiment quel produit ou quelle variante intéresse le client (en 1 phrase courte).'
        : dialectInfo.responseLanguage === 'en'
        ? 'Briefly ask which specific product or variant they mean (1 short question).'
        : 'اسأل العميل باختصار ولطف أي منتج أو لون/مقاس يقصد تحديداً في جملة قصيرة واحدة.';
  }

  return {
    dialect: dialectInfo.dialect,
    responseLanguage: dialectInfo.responseLanguage,
    normalizedText: normalized,
    intent,
    needsClarification: intent === 'ambiguous',
    clarificationHint,
    extractedPhone,
    extractedWilaya,
    extractedQuantity,
    matchedProductId: matchedProduct?.id,
    matchedProductName: matchedProduct?.name,
    keywordsMatched: dialectInfo.matchedSignals,
  };
}

export function buildDarijaLanguageInstruction(analysis: DarijaAnalysisResult): string {
  const dialectDescriptions: Record<DialectCode, string> = {
    dz_darija_ar:
      'Customer wrote in Algerian Darija (Arabic script). Understand Darija expressions (شحال، كاين، بغيت، توصلو، حبة، زوج، دج) fluently and reply in natural, polite Algerian/Arabic that feels clear, warm, and respectful.',
    dz_darija_latin:
      'Customer wrote in Algerian Arabizi (Latin Darija such as ch7al, kayen, bghit, twasslou, 3andkom). Reply clearly in matching polite Arabic/Darija or clear French depending on clarity, staying concise.',
    ar_msa:
      'Customer wrote in Arabic. Reply in clean, natural, polite Arabic.',
    fr: 'Customer wrote in French. Reply in polite, concise French.',
    en: 'Customer wrote in English. Reply in polite, concise English.',
    mixed:
      'Customer mixed Arabic/Darija with French (common Algerian commerce style). Understand the mixed message seamlessly and reply naturally without confusion.',
  };

  const lines = [
    `Detected Customer Dialect: ${analysis.dialect} (${dialectDescriptions[analysis.dialect]})`,
    `Detected Customer Intent: ${analysis.intent}.`,
  ];

  if (analysis.extractedWilaya) {
    lines.push(`Detected Algerian Wilaya: ${analysis.extractedWilaya}.`);
  }
  if (analysis.extractedPhone) {
    lines.push(`Detected Customer Phone: ${analysis.extractedPhone}.`);
  }
  if (analysis.matchedProductName) {
    lines.push(`Likely Catalog Product Mentioned: ${analysis.matchedProductName}.`);
  }
  if (analysis.needsClarification && analysis.clarificationHint) {
    lines.push(`Ambiguity Handling: ${analysis.clarificationHint}`);
  }

  return lines.join('\n');
}
