import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertLength,
  convertWeight,
  formatProductMeasurements,
  PRODUCT_MEASUREMENT_AI_RULE,
  validateProductMeasurements,
} from './productMeasurements';

test('formatProductMeasurements prints only stored physical measurements', () => {
  assert.equal(formatProductMeasurements({}), '');
  const text = formatProductMeasurements({
    length: 20,
    width: 10.5,
    height: 5,
    weight: 250,
    dimensionUnit: 'cm',
    weightUnit: 'g',
  });
  assert.equal(text, 'Dimensions: L 20 × W 10.5 × H 5 cm | Weight: 250 g');
});

test('unit conversions are accurate for known units', () => {
  assert.equal(convertLength(1, 'm', 'cm'), 100);
  assert.equal(convertLength(25, 'mm', 'cm'), 2.5);
  assert.equal(convertLength(2, 'in', 'cm'), 5.08);
  assert.equal(convertWeight(1, 'kg', 'g'), 1000);
  assert.equal(convertWeight(500, 'g', 'kg'), 0.5);
  assert.equal(convertLength(-1, 'cm', 'mm'), undefined);
});

test('validateProductMeasurements rejects invalid numbers and units', () => {
  assert.equal(validateProductMeasurements({ length: 10, dimensionUnit: 'cm' }).valid, true);
  assert.equal(validateProductMeasurements({ length: -3 }).valid, false);
  assert.equal(validateProductMeasurements({ weight: -1 }).valid, false);
  assert.equal(validateProductMeasurements({ dimensionUnit: 'px' }).valid, false);
  assert.equal(validateProductMeasurements({ weightUnit: 'lb' }).valid, false);
});

test('AI measurement rule forbids treating image resolution as physical size', () => {
  assert.match(PRODUCT_MEASUREMENT_AI_RULE, /1080×1920/);
  assert.match(PRODUCT_MEASUREMENT_AI_RULE, /NOT physical dimensions/);
});
