import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { setupTestEnv } from './helpers.js';

setupTestEnv();

const {
    createDialPlanRouter,
    createRateLimiterStore,
    getAccelBackend,
    isRustAccelActive,
    rateAndAggregateCdrs,
    redactLogPii,
    redactLogPiiBatch,
    refreshAccelBackend,
    verifyStripeHmac,
    verifyStripeHmacBatch
} = await import('../src/utils/nativeAccel.js');
const { default: dialPlanService } = await import('../src/services/dialplan.service.js');
const { default: cdrService } = await import('../src/services/cdr.service.js');
const { loadConfig, ConfigError } = await import('../src/config/index.js');
const { default: app } = await import('../src/app.js');
const { default: db } = await import('../src/config/database.js');

after(async () => {
    refreshAccelBackend();
    await db.destroy();
});

function runBoth(fn) {
    refreshAccelBackend(false);
    const rustActive = isRustAccelActive();
    const rust = fn();
    refreshAccelBackend(true);
    assert.equal(getAccelBackend(), 'javascript');
    const js = fn();
    refreshAccelBackend();
    return { rust, js, rustActive };
}

test('VOIP_DISABLE_RUST=1 forces the pure-JS fallback cleanly', () => {
    const prev = process.env.VOIP_DISABLE_RUST;
    try {
        process.env.VOIP_DISABLE_RUST = '1';
        assert.equal(refreshAccelBackend(), 'javascript');
        assert.equal(isRustAccelActive(), false);
    } finally {
        if (prev === undefined) delete process.env.VOIP_DISABLE_RUST;
        else process.env.VOIP_DISABLE_RUST = prev;
        refreshAccelBackend();
    }
});

test('E.164 longest-prefix dial-plan router has 100% parity between Rust N-API and JS', () => {
    const prefixes = ['+1', '+1415', '+1415555', '+1416', '+44', '+442079', '+49', '+4917'];
    // Strictly use fiction-reserved numbers (US +1 NXX 555 01xx, UK +44 20 7946 0xxx)
    // and synthetic non-E.164 short prefixes (< 8 digits) to satisfy fixtures-policy.test.js.
    const numbers = [
        '+14155550123',
        '+14155550199',
        '+12125550100',
        '+14165550101',
        '+442079460123',
        '+442079460999',
        '+442012',
        '+491701',
        '+493012',
        '+353123',
        'invalid'
    ];
    const { rust, js } = runBoth(() => {
        const router = createDialPlanRouter(prefixes);
        return {
            singles: numbers.map((n) => router.resolve(n)),
            batch: Array.from(router.resolveBatch(numbers)),
            joined: Array.from(router.resolveBatchNewline(numbers.join('\n')))
        };
    });
    assert.deepEqual(rust, js);
    assert.deepEqual(rust.singles, [2, 2, 0, 3, 5, 5, 4, 7, 6, -1, -1]);
    assert.equal(dialPlanService.countryForNumber('+442079460123'), 'GB');
    assert.equal(dialPlanService.countryForNumber('+14165550101'), 'CA');
    assert.equal(dialPlanService.countryForNumber('+14155550123'), 'US');
});

test('batch CDR rating and analytics aggregation have 100% parity', () => {
    const startMs = Float64Array.from([0, 0, 0, 10_000, 50_000, NaN]);
    const endMs = Float64Array.from([61_000, 3_600_000, 60_000, 5_000, 185_000, 90_000]);
    const dirs = Uint8Array.from([1, 0, 1, 1, 1, 1]);
    const statuses = Uint8Array.from([3, 3, 3, 4, 3, 6]);
    const rates = Float64Array.from([1, 1, 2, 1, 3, 1]);
    const incs = Uint32Array.from([60, 60, 60, 60, 30, 60]);

    const { rust, js } = runBoth(() => {
        const r = rateAndAggregateCdrs(startMs, endMs, dirs, statuses, rates, incs);
        return { ...r, costsCents: Array.from(r.costsCents) };
    });
    assert.deepEqual(rust, js);
    assert.equal(rust.totalCalls, 6);
    assert.equal(rust.inboundCalls, 1);
    assert.equal(rust.outboundCalls, 5);
    assert.equal(rust.missedCalls, 1);
    assert.equal(rust.failedCalls, 1);
    assert.deepEqual(rust.costsCents, [2, 0, 2, 0, 8, 0]);

    const svc = cdrService.rateAndSummarizeBatch([
        { direction: 'outbound', status: 'completed', answerTime: '2026-01-01T00:00:00Z', endTime: '2026-01-01T00:01:05Z' },
        { direction: 'inbound', status: 'completed', answerTime: '2026-01-01T00:00:00Z', endTime: '2026-01-01T00:10:00Z' }
    ]);
    assert.equal(svc.totalCostDollars, 0.02);
});

test('constant-time Stripe HMAC verification has 100% parity (valid, multi-v1, tampered, expired)', () => {
    const secret = 'whsec_test_parity_secret_987654321';
    const ts = 1700000000;
    const payload = Buffer.from(JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' }));
    const goodSig = crypto.createHmac('sha256', secret).update(`${ts}.`).update(payload).digest('hex');
    const badSig = '0'.repeat(64);

    const cases = [
        { p: payload, h: `t=${ts},v1=${goodSig}`, now: ts + 30, tol: 300, exp: true },
        { p: payload, h: `t=${ts},v1=${badSig},v1=${goodSig}`, now: ts + 30, tol: 300, exp: true },
        { p: payload, h: `t=${ts},v1=${goodSig}`, now: ts + 301, tol: 300, exp: false },
        { p: Buffer.from('tampered'), h: `t=${ts},v1=${goodSig}`, now: ts + 10, tol: 300, exp: false },
        { p: payload, h: 'malformed', now: ts, tol: 300, exp: false }
    ];

    const { rust, js } = runBoth(() => ({
        singles: cases.map((c) => verifyStripeHmac(c.p, c.h, secret, c.now, c.tol)),
        batch: Array.from(verifyStripeHmacBatch(cases.map((c) => c.p), cases.map((c) => c.h), secret, ts + 30, 300))
    }));
    assert.deepEqual(rust, js);
    assert.deepEqual(rust.singles, cases.map((c) => c.exp));
});

test('single-pass PII redactor has 100% parity on phones, emails, JWTs and secret keys', () => {
    const samples = [
        'Dialing +14155550123 for alice.smith@example.com.',
        'Auth failed: Bearer eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ1MSJ9.abcdefghijklmnop12345',
        'Stripe key sk_live_AbCdEf1234567890 and webhook whsec_1234567890abcdef leaked',
        'Clean status ok: 200 latency=12ms count=+5'
    ];
    const { rust, js } = runBoth(() => ({
        singles: samples.map((s) => redactLogPii(s)),
        batch: redactLogPiiBatch(samples)
    }));
    assert.deepEqual(rust, js);
    assert.equal(rust.singles[0], 'Dialing [REDACTED_PHONE] for [REDACTED_EMAIL].');
    assert.equal(rust.singles[1], 'Auth failed: Bearer [REDACTED]');
    assert.equal(rust.singles[2], 'Stripe key [REDACTED_KEY] and webhook [REDACTED_KEY] leaked');
    assert.equal(rust.singles[3], samples[3]);
});

test('fixed-window rate limiter store has 100% parity on counts, expiry and capacity eviction', () => {
    const { rust, js } = runBoth(() => {
        const store = createRateLimiterStore(3);
        const h1 = store.hit('ip:1', 1000, 100);
        const h2 = store.hit('ip:1', 1000, 200);
        const h3 = store.hit('ip:2', 1000, 200);
        const h4 = store.hit('ip:3', 1000, 200);
        const h5 = store.hit('ip:4', 1000, 200); // evicts oldest
        const h6 = store.hit('ip:4', 1000, 1300); // window elapsed
        const sz = store.size();
        store.reset();
        return { h1, h2, h3, h4, h5, h6, sz, afterReset: store.size() };
    });
    assert.deepEqual(rust, js);
    assert.equal(rust.h1.count, 1);
    assert.equal(rust.h2.count, 2);
    assert.equal(rust.h6.count, 1);
    assert.equal(rust.sz, 1);
    assert.equal(rust.afterReset, 0);
});

test('Ponytail audit regressions: case-insensitive placeholder secret, oversized bearer cap, auth no-store, Referer CSRF block', async () => {
    assert.throws(
        () => loadConfig({
            NODE_ENV: 'production',
            JWT_SECRET: 'YOUR-SUPER-SECRET-JWT-KEY-CHANGE-IN-PRODUCTION',
            DATABASE_URL: 'postgresql://app@db.internal:5432/voip',
            STRIPE_SECRET_KEY: 'sk_test_x',
            STRIPE_WEBHOOK_SECRET: 'whsec_x',
            TELNYX_API_KEY: 'KEY_x',
            TELNYX_PUBLIC_KEY: 'pub_x',
            TELNYX_SIP_CONNECTION_ID: '123',
            FRONTEND_URL: 'https://app.example.com',
            BACKEND_URL: 'https://api.example.com'
        }),
        ConfigError
    );

    const giantRes = await request(app)
        .get('/api/wallet')
        .set('Authorization', `Bearer ${'a'.repeat(5000)}`);
    assert.equal(giantRes.status, 401);

    const csrfRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `refreshToken=${'a'.repeat(128)}`)
        .set('Referer', 'https://evil.example.net/steal');
    assert.equal(csrfRes.status, 403);
    assert.equal(csrfRes.headers['cache-control'], 'no-store');
});
