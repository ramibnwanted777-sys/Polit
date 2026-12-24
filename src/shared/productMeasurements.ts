import type { Product } from './types';

export const DIMENSION_UNITS = ['mm', 'cm', 'm', 'in'] as const;
export const WEIGHT_UNITS = ['g', 'kg'] as const;

export type DimensionUnit = (typeof DIMENSION_UNITS)[number];
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

const LENGTH_TO_CM: Record<DimensionUnit, number> = {
  mm: 0.1,
  cm: 1,
  m: 100,
  in: 2.54,
};

const WEIGHT_TO_GRAMS: Record<WeightUnit, number> = {
  g: 1,
  kg: 1000,
};

/** Converts a known physical length between units. Returns undefined for invalid input. */
export function convertLength(
  value: number,
  from: DimensionUnit,
  to: DimensionUnit
): number | undefined {
  if (!Number.isFinite(value) || value < 0) return undefined;
  if (!(from in LENGTH_TO_CM) || !(to in LENGTH_TO_CM)) return undefined;
  const cm = value * LENGTH_TO_CM[from];
  return Math.round((cm / LENGTH_TO_CM[to]) * 1000) / 1000;
}

/** Converts a known physical weight between units. Returns undefined for invalid input. */
export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number | undefined {
  if (!Number.isFinite(value) || value < 0) return undefined;
  if (!(from in WEIGHT_TO_GRAMS) || !(to in WEIGHT_TO_GRAMS)) return undefined;
  const grams = value * WEIGHT_TO_GRAMS[from];
  return Math.round((grams / WEIGHT_TO_GRAMS[to]) * 1000) / 1000;
}

function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

/**
 * Formats verified physical dimensions/weight for the AI catalog context.
 * Returns an empty string when no measurement is stored, so the AI never invents one.
 */
export function formatProductMeasurements(
  product: Pick<Product, 'length' | 'width' | 'height' | 'depth' | 'weight' | 'dimensionUnit' | 'weightUnit'>
): string {
  const unit = product.dimensionUnit || 'cm';
  const dims: string[] = [];
  if (typeof product.length === 'number' && product.length > 0) {
    dims.push(`L ${formatNumber(product.length)}`);
  }
  if (typeof product.width === 'number' && product.width > 0) {
    dims.push(`W ${formatNumber(product.width)}`);
  }
  if (typeof product.height === 'number' && product.height > 0) {
    dims.push(`H ${formatNumber(product.height)}`);
  }
  if (typeof product.depth === 'number' && product.depth > 0) {
    dims.push(`D ${formatNumber(product.depth)}`);
  }
  const parts: string[] = [];
  if (dims.length > 0) {
    parts.push(`Dimensions: ${dims.join(' × ')} ${unit}`);
  }
  if (typeof product.weight === 'number' && product.weight > 0) {
    parts.push(`Weight: ${formatNumber(product.weight)} ${product.weightUnit || 'g'}`);
  }
  return parts.join(' | ');
}

export interface ProductMeasurementValidation {
  valid: boolean;
  errors: string[];
}

/** Validates optional measurement fields before saving a product. */
export function validateProductMeasurements(input: {
  length?: number;
  width?: number;
  height?: number;
  depth?: number;
  weight?: number;
  dimensionUnit?: string;
  weightUnit?: string;
}): ProductMeasurementValidation {
  const errors: string[] = [];
  for (const field of ['length', 'width', 'height', 'depth'] as const) {
    const v = input[field];
    if (v === undefined || v === null) continue;
    if (!Number.isFinite(v) || v < 0 || v > 100000) {
      errors.push(`${field} must be a positive number.`);
    }
  }
  if (input.weight !== undefined && input.weight !== null) {
    if (!Number.isFinite(input.weight) || input.weight < 0 || input.weight > 1_000_000) {
      errors.push('weight must be a positive number.');
    }
  }
  if (input.dimensionUnit && !(DIMENSION_UNITS as readonly string[]).includes(input.dimensionUnit)) {
    errors.push('dimensionUnit must be mm, cm, m, or in.');
  }
  if (input.weightUnit && !(WEIGHT_UNITS as readonly string[]).includes(input.weightUnit)) {
    errors.push('weightUnit must be g or kg.');
  }
  return { valid: errors.length === 0, errors };
}

export const PRODUCT_MEASUREMENT_AI_RULE =
  'Physical measurements: Only state length, width, height, depth, or weight when listed in the product catalog above. Image resolution values (for example 1080×1920) are NOT physical dimensions — never treat them as product size and never invent measurements or units. If no measurement is stored, say you do not have the exact measurement.';
