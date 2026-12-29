import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DATA_DELETION_PAGE_HTML,
  PRIVACY_PAGE_HTML,
  TERMS_PAGE_HTML,
} from '../src/shared/legalPagesHtml';

const pub = resolve(import.meta.dirname, '../public');
writeFileSync(resolve(pub, 'privacy-policy.html'), PRIVACY_PAGE_HTML);
writeFileSync(resolve(pub, 'terms-of-use.html'), TERMS_PAGE_HTML);
writeFileSync(resolve(pub, 'data-deletion.html'), DATA_DELETION_PAGE_HTML);
console.log('Legal pages written.');
