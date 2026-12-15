#!/usr/bin/env node
/**
 * Reproducible benchmark comparing fat-LTO Rust N-API v3 (`rust/voip-fast`)
 * against the 100%-parity pure-JS fallback across all VoIP backend hot paths.
 *
 * Usage:
 *   (cd rust/voip-fast && cargo build --release && cp target/release/libvoip_fast.so voip_fast.node)
 *   node benchmarks/bench_rust_accel.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import {
    createDialPlanRouter,
    createRateLimiterStore,
    getAccelBackend,
    rateAndAggregateCdrs,
    redactLogPii,
    refreshAccelBackend,
    verifyStripeHmacBatch
} from '../packages/backend/src/utils/nativeAccel.js';

function bench(name, iters, fn) {
    for (let i = 0; i < Math.min(8, Math.max(2, Math.floor(iters / 10))); i++) fn();
    const t0 = performance.now();
    let sink = 0;
    for (let i = 0; i < iters; i++) {
        const r = fn();
        sink ^= typeof r === 'number' ? r | 0 : r.length ?? r.totalCalls ?? 1;
    }
    const elapsedMs = performance.now() - t0;
    return { name, iters, elapsedMs, sink };
}

// 1. Dial-plan LPM dataset: 1,500 carrier prefixes, 15,000 E.164 numbers
const prefixes = [];
for (let cc = 10; cc < 99; cc++) {
    prefixes.push(`+${cc}`);
    for (let area = 10; area < 26; area++) {
        prefixes.push(`+${cc}${area}`);
    }
}
const numbers = Array.from({ length: 15_000 }, (_, i) => {
    const cc = 10 + (i % 89);
    const area = 10 + ((i * 7) % 30);
    return `+${cc}${area}${String(100000 + (i % 900000))}`;
});
const numbersJoined = numbers.join('\n');

// 2. CDR batch dataset: 50,000 CDRs
const CDR_N = 50_000;
const startMs = new Float64Array(CDR_N);
const endMs = new Float64Array(CDR_N);
const dirs = new Uint8Array(CDR_N);
const statuses = new Uint8Array(CDR_N);
const rates = new Float64Array(CDR_N);
const incs = new Uint32Array(CDR_N);
for (let i = 0; i < CDR_N; i++) {
    startMs[i] = 1_700_000_000_000 + i * 1000;
    endMs[i] = startMs[i] + ((i * 37) % 900) * 1000;
    dirs[i] = i % 4 === 0 ? 0 : 1;
    statuses[i] = i % 10 === 0 ? 4 : i % 17 === 0 ? 5 : 3;
    rates[i] = 1 + (i % 5);
    incs[i] = i % 3 === 0 ? 30 : 60;
}

// 3. Stripe HMAC-SHA256 batch dataset: 2,000 signed webhooks
const secret = 'whsec_bench_secret_1234567890abcdef';
const nowSec = 1_700_000_050;
const whPayloads = [];
const whSigs = [];
for (let i = 0; i < 2_000; i++) {
    const p = Buffer.from(`{"id":"evt_${i}","type":"checkout.session.completed","amount_total":${1000 + i}}`);
    const ts = nowSec - (i % 120);
    const sig = crypto.createHmac('sha256', secret).update(`${ts}.`).update(p).digest('hex');
    whPayloads.push(p);
    whSigs.push(i % 20 === 0 ? `t=${ts},v1=${'0'.repeat(64)}` : `t=${ts},v1=${sig}`);
}

// 4. Log PII redaction batch: 4,000 structured log lines
const logLines = Array.from({ length: 4_000 }, (_, i) =>
    `[req:${i}] outbound call from +1415555${String(1000 + (i % 9000))} user=alice${i}@voip.example.com ` +
    `auth=Bearer eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ1c2Vy_${i}In0.sig_${i}_abcdefghijklmno ` +
    `key=sk_live_0123456789abcdef${i} status=200`
);

const logNdjson = logLines.join('\n');

// 5. Rate-limit burst batch: 20,000 hits across 2,000 IPs
const rlKeysJoined = Array.from({ length: 20_000 }, (_, i) => `rl:api:198.51.100.${i % 250}:u${i % 8}`).join('\n');

assert.equal(refreshAccelBackend(false), 'rust-napi', 'Expected compiled rust/voip-fast/voip_fast.node to be active');
assert.equal(refreshAccelBackend(true), 'javascript', 'Expected pure-JS fallback to activate');

const cases = [
    {
        name: 'E.164 LPM Dial-Plan (1.5k prefixes, 15k nums)',
        iters: 60,
        setup: () => createDialPlanRouter(prefixes),
        run: (router) => router.resolveBatchNewline(numbersJoined),
        verify: (a, b) => assert.deepEqual(Array.from(a), Array.from(b))
    },
    {
        name: 'Batch CDR Rating + P95 (50,000 CDRs)',
        iters: 40,
        setup: () => null,
        run: () => rateAndAggregateCdrs(startMs, endMs, dirs, statuses, rates, incs),
        verify: (a, b) => {
            assert.equal(a.totalCalls, b.totalCalls);
            assert.equal(a.totalCostCents, b.totalCostCents);
            assert.equal(a.p95DurationSec, b.p95DurationSec);
            assert.deepEqual(Array.from(a.costsCents), Array.from(b.costsCents));
        }
    },
    {
        name: 'Stripe HMAC-SHA256 Verify Batch (2,000)',
        iters: 25,
        setup: () => null,
        run: () => verifyStripeHmacBatch(whPayloads, whSigs, secret, nowSec, 300),
        verify: (a, b) => assert.deepEqual(Array.from(a), Array.from(b))
    },
    {
        name: 'Log PII & Secret Redaction (4,000 lines NDJSON)',
        iters: 40,
        setup: () => null,
        run: () => redactLogPii(logNdjson),
        verify: (a, b) => assert.equal(a, b)
    },
    {
        name: 'Fixed-Window Rate Limiter (20,000 hits)',
        iters: 30,
        setup: () => createRateLimiterStore(50_000),
        run: (store) => {
            store.reset();
            return store.hitBatchNewline(rlKeysJoined, 60_000, 1_700_000_000_000);
        },
        verify: (a, b) => assert.deepEqual(Array.from(a), Array.from(b))
    }
];

console.log('voip-saas-platform Rust N-API v3 Benchmark');
console.log(`Node ${process.version} | ${os.cpus()[0]?.model ?? 'CPU'} (${os.cpus().length} vCPUs)`);
console.log('');
console.log('| Kernel | Pure JS (ms) | Rust N-API (ms) | Speedup | Parity |');
console.log('|---|---:|---:|---:|:---:|');

for (const c of cases) {
    refreshAccelBackend(true);
    assert.equal(getAccelBackend(), 'javascript');
    const jsCtx = c.setup();
    const jsSample = c.run(jsCtx);
    const jsRes = bench(c.name, c.iters, () => c.run(jsCtx));

    refreshAccelBackend(false);
    assert.equal(getAccelBackend(), 'rust-napi');
    const rustCtx = c.setup();
    const rustSample = c.run(rustCtx);
    c.verify(rustSample, jsSample);
    const rustRes = bench(c.name, c.iters, () => c.run(rustCtx));

    const ratio = jsRes.elapsedMs / rustRes.elapsedMs;
    console.log(
        `| ${c.name} | ${jsRes.elapsedMs.toFixed(2)} | ${rustRes.elapsedMs.toFixed(2)} | **${ratio.toFixed(2)}x** | PASS |`
    );
}
