/**
 * Transparent bridge to the optional fat-LTO Rust N-API v3 crate (`rust/voip-fast`)
 * with a 100%-parity pure-JavaScript fallback.
 *
 * Set `VOIP_DISABLE_RUST=1` (or `true`) to force the pure-JS implementation.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let cachedNative = undefined;
let forcedDisabled = null;

function isEnvDisabled() {
    if (forcedDisabled !== null) return forcedDisabled;
    const val = process.env.VOIP_DISABLE_RUST;
    return val === '1' || val === 'true';
}

function tryLoadNative() {
    if (isEnvDisabled()) return null;
    const candidates = [
        path.resolve(here, '../../../../rust/voip-fast/voip_fast.node'),
        path.resolve(process.cwd(), 'rust/voip-fast/voip_fast.node')
    ];
    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
            try {
                const mod = require(candidate);
                if (
                    mod &&
                    typeof mod.NativeDialPlan === 'function' &&
                    typeof mod.rateAndAggregateCdrs === 'function' &&
                    typeof mod.verifyStripeHmac === 'function' &&
                    typeof mod.redactLogPii === 'function' &&
                    typeof mod.NativeRateLimiter === 'function'
                ) {
                    return mod;
                }
            } catch {
                // Fall back cleanly to pure JS if binary ABI mismatches or fails to load.
            }
        }
    }
    return null;
}

export function getNative() {
    if (cachedNative === undefined) {
        cachedNative = tryLoadNative();
    }
    return cachedNative;
}

export function isRustAccelActive() {
    return getNative() !== null;
}

export function getAccelBackend() {
    return isRustAccelActive() ? 'rust-napi' : 'javascript';
}

export function refreshAccelBackend(forceDisable) {
    forcedDisabled = forceDisable === undefined ? null : Boolean(forceDisable);
    cachedNative = tryLoadNative();
    return cachedNative ? 'rust-napi' : 'javascript';
}

// =========================================================================
// 1. E.164 Longest-Prefix Dial-Plan Trie (100%-parity pure-JS implementation)
// =========================================================================

class PureJsDialPlan {
    constructor(prefixes) {
        this.root = { rid: -1, next: Object.create(null) };
        for (let idx = 0; idx < prefixes.length; idx++) {
            const raw = prefixes[idx];
            if (typeof raw !== 'string') continue;
            const start = raw.charCodeAt(0) === 43 ? 1 : 0; // '+'
            let node = this.root;
            let valid = false;
            let bad = false;
            for (let i = start; i < raw.length; i++) {
                const d = raw.charCodeAt(i) - 48;
                if (d < 0 || d > 9) {
                    bad = true;
                    break;
                }
                valid = true;
                let child = node.next[d];
                if (!child) {
                    child = { rid: -1, next: Object.create(null) };
                    node.next[d] = child;
                }
                node = child;
            }
            if (valid && !bad) {
                node.rid = idx;
            }
        }
    }

    resolve(number) {
        if (typeof number !== 'string') return -1;
        const start = number.charCodeAt(0) === 43 ? 1 : 0;
        let node = this.root;
        let best = node.rid;
        for (let i = start; i < number.length; i++) {
            const d = number.charCodeAt(i) - 48;
            if (d < 0 || d > 9) break;
            const child = node.next[d];
            if (!child) break;
            node = child;
            if (node.rid >= 0) best = node.rid;
        }
        return best;
    }

    resolveBatch(numbers) {
        const out = new Int32Array(numbers.length);
        for (let i = 0; i < numbers.length; i++) {
            out[i] = this.resolve(numbers[i]);
        }
        return out;
    }

    resolveBatchNewline(joined) {
        if (!joined) return new Int32Array(0);
        const lines = joined.split('\n');
        const out = new Int32Array(lines.length);
        for (let i = 0; i < lines.length; i++) {
            let line = lines[i];
            if (line.endsWith('\r')) line = line.slice(0, -1);
            out[i] = this.resolve(line);
        }
        return out;
    }
}

export function createDialPlanRouter(prefixes) {
    const native = getNative();
    if (native) {
        return new native.NativeDialPlan(prefixes);
    }
    return new PureJsDialPlan(prefixes);
}

// =========================================================================
// 2. Batch CDR Rating & Analytics Aggregation
// =========================================================================

export function rateAndAggregateCdrs(startMs, endMs, directions, statuses, ratesCentsPerMin, incrementsSec) {
    const native = getNative();
    if (native) {
        return native.rateAndAggregateCdrs(
            startMs instanceof Float64Array ? startMs : Float64Array.from(startMs),
            endMs instanceof Float64Array ? endMs : Float64Array.from(endMs),
            directions instanceof Uint8Array ? directions : Uint8Array.from(directions),
            statuses instanceof Uint8Array ? statuses : Uint8Array.from(statuses),
            ratesCentsPerMin instanceof Float64Array ? ratesCentsPerMin : Float64Array.from(ratesCentsPerMin),
            incrementsSec instanceof Uint32Array ? incrementsSec : Uint32Array.from(incrementsSec)
        );
    }

    const n = Math.min(
        startMs.length,
        endMs.length,
        directions.length,
        statuses.length,
        ratesCentsPerMin.length,
        incrementsSec.length
    );

    const costsCents = new Float64Array(n);
    const durations = new Float64Array(n);
    let answeredCalls = 0;
    let inboundCalls = 0;
    let outboundCalls = 0;
    let missedCalls = 0;
    let busyCalls = 0;
    let failedCalls = 0;
    let totalDurationSec = 0;
    let totalCostCents = 0;

    for (let i = 0; i < n; i++) {
        const s = startMs[i];
        const e = endMs[i];
        const dur = Number.isFinite(s) && Number.isFinite(e) && e > s ? Math.floor((e - s) / 1000) : 0;
        durations[i] = dur;
        totalDurationSec += dur;

        const dir = directions[i];
        if (dir === 0) inboundCalls++;
        else outboundCalls++;

        const st = statuses[i];
        if (st === 2 || st === 3) answeredCalls++;
        else if (st === 4) missedCalls++;
        else if (st === 5) busyCalls++;
        else if (st === 6) failedCalls++;

        let cost = 0;
        if (dir !== 0 && dur > 0) {
            const inc = Math.max(1, incrementsSec[i]);
            const billable = Math.ceil(dur / inc) * inc;
            const rate = ratesCentsPerMin[i];
            if (Number.isFinite(rate) && rate > 0) {
                cost = Math.floor((billable / 60) * rate + 0.5);
            }
        }
        costsCents[i] = cost;
        totalCostCents += cost;
    }

    const averageDurationSec = n > 0 ? Math.floor(totalDurationSec / n + 0.5) : 0;
    let p95DurationSec = 0;
    if (n > 0) {
        durations.sort();
        p95DurationSec = durations[Math.floor(((n - 1) * 95) / 100)];
    }

    return {
        totalCalls: n,
        answeredCalls,
        inboundCalls,
        outboundCalls,
        missedCalls,
        busyCalls,
        failedCalls,
        totalDurationSec,
        totalCostCents,
        averageDurationSec,
        p95DurationSec,
        costsCents
    };
}

// =========================================================================
// 3. Constant-Time Stripe-Style HMAC-SHA256 Webhook Verification
// =========================================================================

function verifyStripeHmacPure(payloadBuf, sigHeader, secret, nowSec, toleranceSec) {
    if (
        !secret ||
        typeof sigHeader !== 'string' ||
        sigHeader === '' ||
        !Number.isFinite(nowSec) ||
        !Number.isFinite(toleranceSec) ||
        toleranceSec < 0
    ) {
        return false;
    }

    let tsRaw = null;
    const v1Buffers = [];
    for (const rawPart of sigHeader.split(',')) {
        const part = rawPart.trim();
        const eq = part.indexOf('=');
        if (eq <= 0) continue;
        const k = part.slice(0, eq).trim();
        const v = part.slice(eq + 1).trim();
        if (k === 't' && tsRaw === null) {
            tsRaw = v;
        } else if (k === 'v1' && /^[0-9a-fA-F]{64}$/.test(v)) {
            v1Buffers.push(Buffer.from(v, 'hex'));
        }
    }

    if (!tsRaw || v1Buffers.length === 0 || !/^\d+$/.test(tsRaw)) return false;
    const ts = Number(tsRaw);
    if (!Number.isSafeInteger(ts) || Math.abs(Math.trunc(nowSec) - ts) > Math.trunc(toleranceSec)) {
        return false;
    }

    const expected = crypto
        .createHmac('sha256', secret)
        .update(`${tsRaw}.`)
        .update(payloadBuf)
        .digest();

    let matched = 0;
    for (const sigBuf of v1Buffers) {
        if (sigBuf.length === expected.length && crypto.timingSafeEqual(expected, sigBuf)) {
            matched = 1;
        }
    }
    return matched === 1;
}

export function verifyStripeHmac(payload, sigHeader, secret, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300) {
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ''), 'utf8');
    const native = getNative();
    if (native) {
        return native.verifyStripeHmac(buf, String(sigHeader ?? ''), String(secret ?? ''), nowSec, toleranceSec);
    }
    return verifyStripeHmacPure(buf, sigHeader, secret, nowSec, toleranceSec);
}

export function verifyStripeHmacBatch(payloads, sigHeaders, secret, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300) {
    const n = Math.min(payloads.length, sigHeaders.length);
    const bufs = new Array(n);
    for (let i = 0; i < n; i++) {
        bufs[i] = Buffer.isBuffer(payloads[i]) ? payloads[i] : Buffer.from(String(payloads[i] ?? ''), 'utf8');
    }
    const native = getNative();
    if (native) {
        return native.verifyStripeHmacBatch(bufs, sigHeaders.slice(0, n), String(secret ?? ''), nowSec, toleranceSec);
    }
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        out[i] = verifyStripeHmacPure(bufs[i], sigHeaders[i], secret, nowSec, toleranceSec) ? 1 : 0;
    }
    return out;
}

// =========================================================================
// 4. Single-Pass Linear-Time Log PII & Secret Redactor
// =========================================================================

const SECRET_PREFIXES = ['sk_live_', 'sk_test_', 'rk_live_', 'rk_test_', 'pk_live_', 'pk_test_', 'whsec_'];
const isAlnum = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isAlpha = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isDigit = (c) => c >= 48 && c <= 57;
const isKeyChar = (c) => isAlnum(c) || c === 95;
const isJwtChar = (c) => isAlnum(c) || c === 95 || c === 45;
const isEmailLocal = (c) => isAlnum(c) || c === 46 || c === 95 || c === 37 || c === 43 || c === 45;
const isDomainChar = (c) => isAlnum(c) || c === 46 || c === 45;

function matchBearerJs(s, i) {
    if (i + 7 >= s.length) return -1;
    if (s.slice(i, i + 7).toLowerCase() !== 'bearer ') return -1;
    if (i > 0 && isAlnum(s.charCodeAt(i - 1))) return -1;
    let j = i + 7;
    while (j < s.length && s.charCodeAt(j) === 32) j++;
    const tokStart = j;
    let dots = 0;
    while (j < s.length) {
        const c = s.charCodeAt(j);
        if (c === 46) dots++;
        else if (!isJwtChar(c)) break;
        j++;
    }
    const tokLen = j - tokStart;
    return (dots === 2 && tokLen >= 20) || tokLen >= 32 ? j : -1;
}

function matchSecretPrefixJs(s, i) {
    if (i > 0 && isKeyChar(s.charCodeAt(i - 1))) return -1;
    for (const p of SECRET_PREFIXES) {
        if (s.startsWith(p, i)) {
            let j = i + p.length;
            while (j < s.length && isKeyChar(s.charCodeAt(j))) j++;
            if (j - (i + p.length) >= 8) return j;
        }
    }
    return -1;
}

function matchE164Js(s, i) {
    if (s.charCodeAt(i) !== 43) return -1;
    if (i > 0 && (isAlnum(s.charCodeAt(i - 1)) || s.charCodeAt(i - 1) === 43)) return -1;
    if (i + 1 >= s.length) return -1;
    const first = s.charCodeAt(i + 1);
    if (first < 49 || first > 57) return -1;
    let j = i + 2;
    while (j < s.length && isDigit(s.charCodeAt(j))) j++;
    const digits = j - (i + 1);
    if (digits < 7 || digits > 15) return -1;
    if (j < s.length && isAlnum(s.charCodeAt(j))) return -1;
    return j;
}

function matchEmailJs(s, start) {
    const c0 = s.charCodeAt(start);
    if (!isEmailLocal(c0) || c0 === 46) return -1;
    if (start > 0 && isEmailLocal(s.charCodeAt(start - 1))) return -1;
    let i = start;
    while (i < s.length && isEmailLocal(s.charCodeAt(i))) i++;
    if (i === start || i >= s.length || s.charCodeAt(i) !== 64) return -1;
    const domStart = i + 1;
    let j = domStart;
    while (j < s.length && isDomainChar(s.charCodeAt(j))) j++;
    while (j > domStart && s.charCodeAt(j - 1) === 46) j--;
    const dom = s.slice(domStart, j);
    if (!dom || dom.indexOf('.') === -1 || dom.startsWith('.') || dom.startsWith('-') || dom.endsWith('-')) {
        return -1;
    }
    const labels = dom.split('.');
    if (labels.length < 2) return -1;
    for (const lbl of labels) {
        if (!lbl) return -1;
    }
    const tld = labels[labels.length - 1];
    if (tld.length < 2) return -1;
    for (let k = 0; k < tld.length; k++) {
        if (!isAlpha(tld.charCodeAt(k))) return -1;
    }
    return j;
}

function redactLogPiiPure(input) {
    if (typeof input !== 'string' || input.length === 0) return input;
    let out = null;
    let lastCopy = 0;
    let i = 0;
    while (i < input.length) {
        const c = input.charCodeAt(i);
        let end = -1;
        let repl = null;

        if (c === 66 || c === 98) {
            end = matchBearerJs(input, i);
            if (end !== -1) repl = 'Bearer [REDACTED]';
        } else if (c === 115 || c === 114 || c === 112 || c === 119) {
            end = matchSecretPrefixJs(input, i);
            if (end !== -1) {
                repl = '[REDACTED_KEY]';
            } else {
                end = matchEmailJs(input, i);
                if (end !== -1) repl = '[REDACTED_EMAIL]';
            }
        } else if (c === 43) {
            end = matchE164Js(input, i);
            if (end !== -1) repl = '[REDACTED_PHONE]';
        } else if (isEmailLocal(c) && c !== 46) {
            end = matchEmailJs(input, i);
            if (end !== -1) repl = '[REDACTED_EMAIL]';
        }

        if (end !== -1 && repl !== null) {
            if (out === null) out = '';
            out += input.slice(lastCopy, i) + repl;
            lastCopy = end;
            i = end;
        } else {
            i++;
        }
    }
    return out === null ? input : out + input.slice(lastCopy);
}

export function redactLogPii(input) {
    if (typeof input !== 'string' || input.length === 0) return input;
    const native = getNative();
    if (native) return native.redactLogPii(input);
    return redactLogPiiPure(input);
}

export function redactLogPiiBatch(inputs) {
    const native = getNative();
    if (native) return native.redactLogPiiBatch(inputs);
    return inputs.map(redactLogPiiPure);
}

// =========================================================================
// 5. Bounded In-Process Fixed-Window Rate Limiter Store
// =========================================================================

class PureJsRateLimiter {
    constructor(maxKeys = 50000) {
        this.maxKeys = Math.max(1, maxKeys);
        this.store = new Map();
    }

    prune(nowMs) {
        for (const [k, entry] of this.store) {
            if (entry.resetAt <= nowMs) this.store.delete(k);
        }
        if (this.store.size >= this.maxKeys) {
            let excess = this.store.size - this.maxKeys + 1;
            for (const k of this.store.keys()) {
                if (excess-- <= 0) break;
                this.store.delete(k);
            }
        }
    }

    hit(key, windowMs, nowMs) {
        let entry = this.store.get(key);
        if (!entry || entry.resetAt <= nowMs) {
            if (this.store.size >= this.maxKeys) this.prune(nowMs);
            entry = { count: 0, resetAt: nowMs + windowMs };
            this.store.set(key, entry);
        }
        entry.count += 1;
        return { count: entry.count, resetAt: entry.resetAt };
    }

    hitBatch(keys, windowMs, nowMs) {
        const counts = new Uint32Array(keys.length);
        for (let i = 0; i < keys.length; i++) {
            counts[i] = this.hit(keys[i], windowMs, nowMs).count;
        }
        return counts;
    }

    hitBatchNewline(joined, windowMs, nowMs) {
        if (!joined) return new Uint32Array(0);
        const lines = joined.split('\n');
        const counts = new Uint32Array(lines.length);
        for (let i = 0; i < lines.length; i++) {
            let key = lines[i];
            if (key.endsWith('\r')) key = key.slice(0, -1);
            counts[i] = this.hit(key, windowMs, nowMs).count;
        }
        return counts;
    }

    reset() {
        this.store.clear();
    }

    size() {
        return this.store.size;
    }
}

export function createRateLimiterStore(maxKeys = 50000) {
    const native = getNative();
    if (native) {
        return new native.NativeRateLimiter(maxKeys);
    }
    return new PureJsRateLimiter(maxKeys);
}
