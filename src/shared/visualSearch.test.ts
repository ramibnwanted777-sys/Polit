import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchCatalogProductsByVisualAttributes,
  normalizeExtractedImageAttributes,
} from './visualSearch';
import type { Product } from './types';

function makeProduct(overrides: Partial<Product>): Product {
  const now = new Date().toISOString();
  return {
    id: overrides.id || 'prod_1',
    businessId: 'biz_1',
    name: overrides.name || 'Sample Product',
    description: overrides.description || '',
    sku: overrides.sku || 'SKU-1',
    category: overrides.category || 'Apparel',
    price: overrides.price ?? 5000,
    salePrice: overrides.salePrice,
    stockQuantity: overrides.stockQuantity ?? 10,
    available: overrides.available ?? true,
    sizes: overrides.sizes ?? ['M', 'L'],
    colors: overrides.colors ?? ['Black'],
    imageUrl: overrides.imageUrl,
    images: overrides.images,
    createdAt: now,
    updatedAt: now,
  };
}

describe('Visual Product Search & Grounded Catalog Matching', () => {
  it('normalizes structured JSON or fallback attribute strings cleanly', () => {
    const parsed = normalizeExtractedImageAttributes(
      JSON.stringify({
        category: 'Jackets',
        colors: ['Black', 'BLACK', '  noire '],
        keywords: ['leather', 'jacket', 'winter'],
        description: 'Black winter leather jacket with zipper',
        confidence: 0.91,
      })
    );
    assert.equal(parsed.category, 'Jackets');
    assert.deepEqual(parsed.colors, ['black', 'noire']);
    assert.equal(parsed.confidence, 0.91);

    const clamped = normalizeExtractedImageAttributes({ confidence: 9.5, colors: [] });
    assert.equal(clamped.confidence, 1);
  });

  it('matches catalog products using category, keywords, and multilingual color aliases', () => {
    const catalog: Product[] = [
      makeProduct({
        id: 'p_jacket',
        name: 'Classic Leather Jacket',
        category: 'Winter Jackets',
        description: 'Genuine black leather winter jacket',
        sku: 'JKT-99',
        price: 12000,
        colors: ['أسود'],
      }),
      makeProduct({
        id: 'p_sneakers',
        name: 'Urban Running Sneakers',
        category: 'Shoes',
        description: 'Lightweight white running shoes',
        sku: 'SH-20',
        price: 6800,
        colors: ['White'],
      }),
    ];

    const result = matchCatalogProductsByVisualAttributes(catalog, {
      category: 'Jackets',
      colors: ['black'],
      keywords: ['leather', 'winter', 'jacket'],
      description: 'Black leather winter jacket',
      confidence: 0.88,
    });

    assert.equal(result.ok, true);
    assert.equal(result.matches.length >= 1, true);
    assert.equal(result.matches[0].product.id, 'p_jacket');
    assert.equal(result.lowConfidence, false);
    assert.ok(result.promptContext.includes('Classic Leather Jacket'));
    assert.ok(result.promptContext.includes('JKT-99'));
  });

  it('excludes out-of-stock products when hideOutOfStock is enabled', () => {
    const catalog: Product[] = [
      makeProduct({
        id: 'p_oos',
        name: 'Out of Stock Leather Jacket',
        category: 'Jackets',
        available: false,
        stockQuantity: 0,
        colors: ['Black'],
      }),
      makeProduct({
        id: 'p_instock',
        name: 'In Stock Leather Jacket',
        category: 'Jackets',
        available: true,
        stockQuantity: 5,
        colors: ['Black'],
      }),
    ];

    const res = matchCatalogProductsByVisualAttributes(
      catalog,
      {
        category: 'Jackets',
        colors: ['black'],
        keywords: ['leather', 'jacket'],
        description: 'Black jacket',
        confidence: 0.85,
      },
      { hideOutOfStock: true }
    );

    assert.equal(res.matches.length, 1);
    assert.equal(res.matches[0].product.id, 'p_instock');
  });

  it('refuses to invent matches when catalog is empty or confidence is low', () => {
    const emptyRes = matchCatalogProductsByVisualAttributes([], {
      category: 'Shoes',
      colors: ['Red'],
      keywords: ['sneakers'],
      description: 'Red sneakers',
      confidence: 0.9,
    });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.lowConfidence, true);
    assert.ok(emptyRes.promptContext.includes('Do NOT guess'));
  });
});
