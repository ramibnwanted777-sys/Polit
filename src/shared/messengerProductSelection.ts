import type { Product } from './types';

/**
 * Product relevance selection for Messenger AI replies.
 *
 * Only the products that relate to the customer message or the recent
 * conversation are sent to the AI (max 8), with Arabic / French / Darija
 * spellings so the model recognizes the product in any language.
 */

export const MAX_MESSENGER_PROMPT_PRODUCTS = 8;

/** Common retail words across Arabic, Algerian Darija, Arabizi, French and English. */
const SPELLING_GROUPS: string[][] = [
  ['ساعة', 'ساعه', 'ساعات', 'montre', 'montres', 'watch', 'watches', 'smartwatch', 'smart watch', 'sa3a', 'saa3a', 'sa3ah', 'monto'],
  ['ساعة ذكية', 'ساعه ذكيه', 'smartwatch', 'smart watch', 'montre connectée', 'montre connectee'],
  ['هاتف', 'تليفون', 'بورطابل', 'بورتابل', 'portable', 'téléphone', 'telephone', 'phone', 'smartphone', 'telifoun', 'tilifoun', 'boutable'],
  ['حذاء', 'احذية', 'أحذية', 'صباط', 'صباطات', 'شوز', 'chaussure', 'chaussures', 'shoes', 'shoe', 'sbat', 'sbatat'],
  ['حقيبة', 'حقائب', 'شنطة', 'ساك', 'sac', 'sacs', 'bag', 'bags', 'handbag', 'sak'],
  ['سماعة', 'سماعات', 'كاسك', 'casque', 'écouteurs', 'ecouteurs', 'headphones', 'headset', 'airpods', 'kask'],
  ['نظارات', 'نظارة', 'lunettes', 'glasses', 'lunette', 'solar'],
  ['عطر', 'عطور', 'parfum', 'parfums', 'perfume', '3itr', 'itir'],
  ['فستان', 'فساتين', 'روبة', 'روب', 'robe', 'dress', 'fostan'],
  ['قميص', 'قمصان', 'chemise', 'chemises', 'shirt', 'shirts', 'chemiz'],
  ['تيشيرت', 'تي شيرت', 't-shirt', 'tshirt', 'tee shirt', 'تيشرت'],
  ['سروال', 'بنطلون', 'pantalon', 'pants', 'jean', 'jeans', 'sirwal', 'pontalon'],
  ['جاكيت', 'جاكيتات', 'veste', 'jacket', 'blouson', 'jaket'],
  ['سويتر', 'فلان', 'pull', 'sweat', 'hoodie', 'sweat-shirt', 'sweater'],
  ['لعبة', 'العاب', 'ألعاب', 'jouet', 'jouets', 'toy', 'toys', 'lo3ba'],
  ['دمية', 'دمى', 'poupée', 'poupee', 'doll', 'poupee'],
  ['قهوة', 'قهوه', 'café', 'cafe', 'coffee', 'qahwa', 'kahwa'],
  ['شاي', 'thé', 'the', 'tea', 'chay'],
  ['عسل', 'miel', 'honey', '3sal'],
  ['تمر', 'دقلة', 'دقله', 'dattes', 'dates', 'dagla'],
  ['زيت', 'huile', 'oil', 'zit'],
  ['أرز', 'رز', 'riz', 'rice', 'roz'],
  ['سكر', 'sucre', 'sugar', 'sokar'],
  ['حليب', 'لبن', 'lait', 'milk', 'hlib'],
  ['كريم', 'كريمات', 'crème', 'creme', 'cream', 'krim'],
  ['مكياج', 'maquillage', 'makeup', 'cosmetics'],
  ['لابتوب', 'حاسوب', 'ordinateur', 'laptop', 'pc', 'computer'],
  ['شاحن', 'شارجور', 'شارج', 'chargeur', 'charger'],
  ['شنطة مدرسية', 'cartable', 'school bag', 'sac à dos', 'sac a dos', 'sacados'],
  ['مكتب', 'bureau', 'desk', 'table', 'طاولة', 'طاوله'],
  ['كرسي', 'chaise', 'chair', 'korsi'],
  ['سرير', 'lit', 'bed'],
  ['مكواة', 'fer à repasser', 'fer a repasser', 'iron'],
  ['خلاط', 'mixeur', 'mixer', 'blender'],
  ['طنجرة', 'مقلاة', 'casserole', 'poêle', 'poele', 'pan', 'pot'],
  ['منظف', 'détergent', 'detergent', 'cleaner'],
  ['صابون', 'savon', 'soap'],
  ['شامبو', 'shampooing', 'shampoo'],
];

function fold(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function compact(input: string): string {
  return fold(input).replace(/[^\p{L}\p{N}]+/gu, '');
}

function tokensOf(input: string): string[] {
  return fold(input)
    .split(/[^\p{L}\p{N}]+/u)
    .map((t) => t.trim())
    .filter(Boolean);
}

function hasArabic(input: string): boolean {
  return /[\u0600-\u06FF]/.test(input);
}

function tokenMatches(token: string, term: string): boolean {
  if (!token || !term) return false;
  if (token === term) return true;
  if (hasArabic(term)) {
    // Arabic words carry prefixes (ال، و، ب...) so compact containment is needed.
    const compactToken = compact(token);
    const compactTerm = compact(term);
    return compactTerm.length >= 3 && compactToken.includes(compactTerm);
  }
  if (term.length >= 4 && (token.startsWith(term) || term.startsWith(token) && token.length >= 3)) {
    return true;
  }
  return false;
}

/** All known Arabic / French / Darija / Arabizi spellings related to a word. */
function spellingVariantsForWord(word: string): string[] {
  const foldedWord = fold(word);
  if (foldedWord.length < 2) return [];
  const out = new Set<string>();
  for (const group of SPELLING_GROUPS) {
    const inGroup = group.some((term) =>
      term
        .split(/\s+/)
        .some((part) => tokenMatches(foldedWord, fold(part)))
    );
    if (inGroup) {
      for (const term of group) out.add(term);
    }
  }
  return [...out];
}

/** Arabic/French/Darija spellings for a product name, shown to the AI next to the product. */
export function getProductSpellings(product: Product, maxSpellings = 8): string[] {
  const nameFold = fold(product.name || '');
  const seen = new Set<string>([compact(product.name || ''), compact(product.sku || '')]);
  const spellings: string[] = [];
  for (const word of tokensOf(product.name || '')) {
    if (word.length < 2) continue;
    if (nameFold.includes(word)) seen.add(compact(word));
    for (const variant of spellingVariantsForWord(word)) {
      const key = compact(variant);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      spellings.push(variant);
      if (spellings.length >= maxSpellings) return spellings;
    }
  }
  return spellings;
}

interface PreparedProduct {
  product: Product;
  nameFold: string;
  nameCompact: string;
  skuFold: string;
  skuCompact: string;
  categoryFold: string;
  nameTokens: string[];
  spellingVariants: string[];
  stockRank: number;
}

function prepare(product: Product): PreparedProduct {
  const nameTokens = tokensOf(product.name || '').filter((t) => t.length >= 2);
  const variants = new Set<string>();
  for (const token of nameTokens) {
    for (const v of spellingVariantsForWord(token)) variants.add(fold(v));
  }
  const inStock = Boolean(product.available && product.stockQuantity > 0);
  const promo = Boolean(product.salePrice && product.salePrice > 0 && product.salePrice < product.price);
  return {
    product,
    nameFold: fold(product.name || ''),
    nameCompact: compact(product.name || ''),
    skuFold: fold(product.sku || ''),
    skuCompact: compact(product.sku || ''),
    categoryFold: fold(product.category || ''),
    nameTokens,
    spellingVariants: [...variants],
    stockRank: (inStock ? 2 : 0) + (promo ? 1 : 0),
  };
}

interface QueryPrep {
  folded: string;
  comp: string;
  tokens: string[];
}

function prepareQuery(text: string): QueryPrep {
  const folded = fold(text || '');
  return {
    folded,
    comp: compact(text || ''),
    tokens: tokensOf(text || ''),
  };
}

function queryMatchesTerm(query: QueryPrep, term: string): boolean {
  const foldedTerm = fold(term);
  if (!foldedTerm) return false;
  if (hasArabic(foldedTerm)) {
    const compTerm = compact(foldedTerm);
    if (compTerm.length >= 3 && query.comp.includes(compTerm)) return true;
    return query.tokens.some((t) => tokenMatches(t, foldedTerm));
  }
  return query.tokens.some((t) => tokenMatches(t, foldedTerm));
}

function scorePrepared(prepared: PreparedProduct, query: QueryPrep): number {
  if (!query.folded.trim()) return 0;
  let score = 0;

  if (prepared.skuCompact.length >= 3 && query.comp.includes(prepared.skuCompact)) {
    score += 12;
  }
  if (prepared.nameCompact.length >= 3 && query.comp.includes(prepared.nameCompact)) {
    score += 10;
  }
  for (const token of prepared.nameTokens) {
    if (token.length < 2) continue;
    if (queryMatchesTerm(query, token)) score += 3;
  }
  let spellingHit = false;
  for (const variant of prepared.spellingVariants) {
    if (queryMatchesTerm(query, variant)) {
      spellingHit = true;
      break;
    }
  }
  if (spellingHit) score += 4;

  if (prepared.categoryFold.length >= 3) {
    const categoryTokens = tokensOf(prepared.categoryFold).filter((t) => t.length >= 3);
    if (categoryTokens.some((t) => queryMatchesTerm(query, t))) score += 2;
  }

  return score;
}

/**
 * Products whose name, SKU, spelling alias or category appear in the text.
 * Used for sending the right product photo.
 */
export function matchProductsBySpellingOrSku(
  text: string | undefined,
  products: Product[] | undefined
): Product[] {
  const query = prepareQuery(text || '');
  if (!query.folded.trim()) return [];
  return (products ?? []).filter((product) => {
    const prepared = prepare(product);
    if (prepared.skuCompact.length >= 3 && query.comp.includes(prepared.skuCompact)) return true;
    if (prepared.nameCompact.length >= 3 && query.comp.includes(prepared.nameCompact)) return true;
    if (prepared.nameTokens.some((token) => token.length >= 2 && queryMatchesTerm(query, token))) {
      return true;
    }
    return prepared.spellingVariants.some((variant) => queryMatchesTerm(query, variant));
  });
}

export interface RelevantProductSelection {
  products: Product[];
  /** True when at least one product was explicitly matched (not only fallback). */
  matched: boolean;
}

/** True for general catalog questions like "هل لديكم منتجات" / "what do you have?". */
export function isGeneralCatalogQuestion(text: string | undefined): boolean {
  const folded = fold(text || '');
  if (!folded.trim()) return false;
  return /(هل\s*(عندكم|لديكم|تتوفر|كاين|توجد)|عندكم|واش\s*(عندكم|كاين)|شنو\s*عندكم|وش\s*عندكم|ما\s*(هي\s*)?(المنتجات|السلع)|المنتجات\s*(المتوفره|المتاحه|المتوفرة|المتاحة)?|قائمه\s*المنتجات|الكتالوج|منتجاتكم|what\s+do\s+you\s+(have|sell)|do\s+you\s+have\s+(any\s+)?products|what\s+products|your\s+products|vos\s+produits|quels\s+produits|avez[-\s]?vous\s+des\s+produits|catalogue|produits\s+disponibles)/.test(
    folded
  );
}

/**
 * Picks at most `maxProducts` products relevant to the customer message and the
 * recent conversation. Out-of-stock products that the customer explicitly asks
 * about stay in the list so the AI can say they are out of stock. When nothing
 * matches, a small in-stock fallback (max 8) is returned so generic questions
 * like "what do you have?" still work.
 */
export function selectRelevantMessengerProducts(params: {
  products: Product[];
  customerMessage?: string;
  conversationHistory?: { role: 'user' | 'model'; text: string }[];
  maxProducts?: number;
  hideOutOfStock?: boolean;
}): RelevantProductSelection {
  const maxProducts = Math.max(1, Math.min(params.maxProducts ?? MAX_MESSENGER_PROMPT_PRODUCTS, 8));
  const products = params.products ?? [];
  if (products.length === 0) return { products: [], matched: false };

  const customerQuery = prepareQuery(params.customerMessage || '');
  const historyText = (params.conversationHistory ?? [])
    .slice(-8)
    .map((m) => m.text || '')
    .join('\n');
  const historyQuery = prepareQuery(historyText);

  const scored = products.map((product, index) => {
    const prepared = prepare(product);
    const customerScore = scorePrepared(prepared, customerQuery);
    const historyScore = scorePrepared(prepared, historyQuery);
    return {
      product,
      index,
      score: customerScore * 2 + historyScore,
      explicitlyMatched: customerScore > 0 || historyScore > 0,
      stockRank: prepared.stockRank,
    };
  });

  const matched = scored
    .filter((s) => s.explicitlyMatched)
    .sort((a, b) => b.score - a.score || b.stockRank - a.stockRank || a.index - b.index)
    .slice(0, maxProducts);

  if (matched.length > 0) {
    return { products: matched.map((m) => m.product), matched: true };
  }

  const hideOutOfStock = params.hideOutOfStock !== false;
  // General questions ("هل لديكم منتجات", "what do you have?") and messages with
  // no product keyword must list available products. Prefer in-stock products,
  // then products marked available even if stock is 0, and finally the catalog
  // itself (flagged OUT OF STOCK) so the AI never sees an empty catalog when the
  // store has products.
  const inStockPool = scored.filter((s) => s.stockRank >= 2);
  const availablePool = scored.filter((s) => s.product.available !== false);
  let fallbackPool = inStockPool;
  if (fallbackPool.length === 0) fallbackPool = availablePool;
  if (fallbackPool.length === 0 && !hideOutOfStock) fallbackPool = scored;
  if (fallbackPool.length === 0) fallbackPool = scored;
  const fallback = fallbackPool
    .sort((a, b) => b.stockRank - a.stockRank || a.index - b.index)
    .slice(0, maxProducts);

  return { products: fallback.map((m) => m.product), matched: false };
}
