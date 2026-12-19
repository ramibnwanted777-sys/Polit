import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function read(rel: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(html|ts|tsx|js|jsx|json|css)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('production audit: Express API and Worker share Super Admin RBAC for money and plans', () => {
  const server = read('server.ts');
  const worker = read('src/worker/app.ts');
  for (const source of [server, worker]) {
    assert.match(source, /app\.post\('\/api\/admin\/payment-requests\/:id\/review',\s*requireSuper/);
    assert.match(source, /app\.post\('\/api\/admin\/subscriptions\/assign',\s*requireSuper/);
    assert.match(source, /app\.post\('\/api\/admin\/subscriptions\/status',\s*requireSuper/);
    assert.match(source, /app\.post\('\/api\/admin\/plans',\s*requireSuper/);
    assert.match(source, /app\.get\('\/api\/admin\/businesses',\s*require(?:Admin|PlatformAdmin)/);
  }
  assert.match(server, /getAllRegisteredBusinesses/);
});

test('production audit: merchant email/password signup is gated by email verification', () => {
  const app = read('src/App.tsx');
  assert.match(app, /!user\.emailVerified/);
  assert.match(app, /EmailVerificationGate/);
  assert.match(app, /resendFirebaseVerificationEmail/);
  const client = read('src/services/firebaseClient.ts');
  assert.match(client, /sendEmailVerification/);
});

test('production audit: no third-party advertising remains in app source or HTML', () => {
  const forbidden = [
    /afders\.org/i,
    /bicea\.org/i,
    /adsbygoogle/i,
    /googlesyndication/i,
    /propellerads/i,
    /adsterra/i,
    /popads/i,
    /popunder/i,
    /onclickads/i,
  ];
  const thisTest = path.resolve(process.cwd(), 'src/server/productionAudit.test.ts');
  const files = [path.resolve(process.cwd(), 'index.html'), ...walk(path.resolve(process.cwd(), 'src'))].filter(
    (file) => path.resolve(file) !== thisTest
  );
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of forbidden) {
      assert.equal(pattern.test(content), false, `${path.relative(process.cwd(), file)} matches ${pattern}`);
    }
  }
});

test('production audit: Firestore rules restrict payment review and subscription activation to Super Admin', () => {
  const rules = read('firestore.rules');
  assert.match(rules, /match \/paymentRequests\/\{requestId\}[\s\S]*?allow update: if isSuperAdmin\(\)/);
  assert.match(rules, /match \/businessSubscriptions\/\{businessId\}[\s\S]*?isSuperAdmin\(\)/);
  assert.match(rules, /match \/subscriptionPlans\/\{planId\}[\s\S]*?allow create: if isSuperAdmin\(\)/);
});
