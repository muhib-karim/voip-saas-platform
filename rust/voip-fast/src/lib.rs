#![deny(clippy::all)]

use napi::bindgen_prelude::{Buffer, Float64Array, Int32Array, Uint32Array, Uint8Array};
use napi_derive::napi;

pub mod cdr;
pub mod dialplan;
pub mod pii;
pub mod ratelimit;
pub mod webhook;

#[napi]
pub fn voip_fast_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[napi]
pub struct NativeDialPlan {
    trie: dialplan::DialPlanTrie,
}

#[napi]
impl NativeDialPlan {
    #[napi(constructor)]
    pub fn new(prefixes: Vec<String>) -> Self {
        Self {
            trie: dialplan::DialPlanTrie::from_prefixes(&prefixes),
        }
    }

    #[napi]
    pub fn resolve(&self, number: String) -> i32 {
        self.trie.resolve_bytes(number.as_bytes())
    }

    #[napi]
    pub fn resolve_batch(&self, numbers: Vec<String>) -> Int32Array {
        Int32Array::new(self.trie.resolve_batch(&numbers))
    }

    #[napi]
    pub fn resolve_batch_newline(&self, joined: String) -> Int32Array {
        Int32Array::new(self.trie.resolve_batch_newline(&joined))
    }
}

#[napi(object)]
pub struct CdrAggregateResult {
    pub total_calls: u32,
    pub answered_calls: u32,
    pub inbound_calls: u32,
    pub outbound_calls: u32,
    pub missed_calls: u32,
    pub busy_calls: u32,
    pub failed_calls: u32,
    pub total_duration_sec: f64,
    pub total_cost_cents: f64,
    pub average_duration_sec: f64,
    pub p95_duration_sec: f64,
    pub costs_cents: Float64Array,
}

#[napi]
pub fn rate_and_aggregate_cdrs(
    start_ms: Float64Array,
    end_ms: Float64Array,
    directions: Uint8Array,
    statuses: Uint8Array,
    rates_cents_per_min: Float64Array,
    increments_sec: Uint32Array,
) -> CdrAggregateResult {
    let summary = cdr::rate_and_aggregate(
        start_ms.as_ref(),
        end_ms.as_ref(),
        directions.as_ref(),
        statuses.as_ref(),
        rates_cents_per_min.as_ref(),
        increments_sec.as_ref(),
    );
    CdrAggregateResult {
        total_calls: summary.total_calls,
        answered_calls: summary.answered_calls,
        inbound_calls: summary.inbound_calls,
        outbound_calls: summary.outbound_calls,
        missed_calls: summary.missed_calls,
        busy_calls: summary.busy_calls,
        failed_calls: summary.failed_calls,
        total_duration_sec: summary.total_duration_sec,
        total_cost_cents: summary.total_cost_cents,
        average_duration_sec: summary.average_duration_sec,
        p95_duration_sec: summary.p95_duration_sec,
        costs_cents: Float64Array::new(summary.costs_cents),
    }
}

#[napi]
pub fn verify_stripe_hmac(
    payload: Buffer,
    sig_header: String,
    secret: String,
    now_sec: f64,
    tolerance_sec: f64,
) -> bool {
    if !now_sec.is_finite() || !tolerance_sec.is_finite() {
        return false;
    }
    webhook::verify_stripe_hmac(
        payload.as_ref(),
        &sig_header,
        &secret,
        now_sec as i64,
        tolerance_sec as i64,
    )
}

#[napi]
pub fn verify_stripe_hmac_batch(
    payloads: Vec<Buffer>,
    sig_headers: Vec<String>,
    secret: String,
    now_sec: f64,
    tolerance_sec: f64,
) -> Uint8Array {
    let n = payloads.len().min(sig_headers.len());
    if !now_sec.is_finite() || !tolerance_sec.is_finite() {
        return Uint8Array::new(vec![0u8; n]);
    }
    let slices: Vec<&[u8]> = payloads.iter().take(n).map(|b| b.as_ref()).collect();
    Uint8Array::new(webhook::verify_stripe_hmac_batch_slices(
        &slices,
        &sig_headers[..n],
        &secret,
        now_sec as i64,
        tolerance_sec as i64,
    ))
}

#[napi]
pub fn redact_log_pii(input: String) -> String {
    pii::redact_pii(&input)
}

#[napi]
pub fn redact_log_pii_batch(inputs: Vec<String>) -> Vec<String> {
    inputs.iter().map(|s| pii::redact_pii(s)).collect()
}

#[napi(object)]
pub struct RateLimitHit {
    pub count: u32,
    pub reset_at: f64,
}

#[napi]
pub struct NativeRateLimiter {
    store: ratelimit::FixedWindowStore,
}

#[napi]
impl NativeRateLimiter {
    #[napi(constructor)]
    pub fn new(max_keys: u32) -> Self {
        Self {
            store: ratelimit::FixedWindowStore::new(max_keys as usize),
        }
    }

    #[napi]
    pub fn hit(&mut self, key: String, window_ms: f64, now_ms: f64) -> RateLimitHit {
        let (count, reset_at) = self.store.hit(&key, window_ms, now_ms);
        RateLimitHit { count, reset_at }
    }

    #[napi]
    pub fn hit_batch(&mut self, keys: Vec<String>, window_ms: f64, now_ms: f64) -> Uint32Array {
        let mut counts = Vec::with_capacity(keys.len());
        for k in &keys {
            let (c, _) = self.store.hit(k, window_ms, now_ms);
            counts.push(c);
        }
        Uint32Array::new(counts)
    }

    #[napi]
    pub fn hit_batch_newline(&mut self, joined: String, window_ms: f64, now_ms: f64) -> Uint32Array {
        Uint32Array::new(self.store.hit_batch_newline(&joined, window_ms, now_ms))
    }

    #[napi]
    pub fn reset(&mut self) {
        self.store.reset();
    }

    #[napi]
    pub fn size(&self) -> u32 {
        self.store.len() as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hmac::{Hmac, Mac};
    use sha2::Sha256;

    #[test]
    fn dialplan_longest_prefix_match() {
        let prefixes = vec![
            "+1".to_string(),
            "+1415".to_string(),
            "+44".to_string(),
            "+447".to_string(),
            "+49".to_string(),
        ];
        let trie = dialplan::DialPlanTrie::from_prefixes(&prefixes);
        assert_eq!(trie.resolve_bytes(b"+14155550123"), 1);
        assert_eq!(trie.resolve_bytes(b"+12125550123"), 0);
        assert_eq!(trie.resolve_bytes(b"+447911123456"), 3);
        assert_eq!(trie.resolve_bytes(b"+442079460123"), 2);
        assert_eq!(trie.resolve_bytes(b"+81312345678"), -1);
    }

    #[test]
    fn cdr_rating_and_p95() {
        let summary = cdr::rate_and_aggregate(
            &[0.0, 0.0, 0.0],
            &[61_000.0, 3_600_000.0, 60_000.0],
            &[1, 0, 1],
            &[3, 3, 3],
            &[1.0, 1.0, 2.0],
            &[60, 60, 60],
        );
        assert_eq!(summary.total_calls, 3);
        assert_eq!(summary.inbound_calls, 1);
        assert_eq!(summary.outbound_calls, 2);
        assert_eq!(summary.costs_cents, vec![2.0, 0.0, 2.0]);
        assert!((summary.total_cost_cents - 4.0).abs() < 1e-9);
    }

    #[test]
    fn stripe_hmac_constant_time_verification() {
        let secret = "whsec_unit_test_secret_12345678";
        let payload = b"{\"id\":\"evt_1\",\"type\":\"checkout.session.completed\"}";
        let ts = 1_700_000_000i64;
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(ts.to_string().as_bytes());
        mac.update(b".");
        mac.update(payload);
        let hex: String = mac
            .finalize()
            .into_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let header = format!("t={ts},v1=0000000000000000000000000000000000000000000000000000000000000000,v1={hex}");
        assert!(webhook::verify_stripe_hmac(payload, &header, secret, ts + 10, 300));
        assert!(!webhook::verify_stripe_hmac(payload, &header, secret, ts + 400, 300));
        assert!(!webhook::verify_stripe_hmac(b"tampered", &header, secret, ts + 10, 300));
    }

    #[test]
    fn pii_redaction_covers_phones_emails_jwts_and_keys() {
        let line = "Call from +14155550123 for alice@example.com with Bearer eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIxMjM0NSJ9.signaturepart123456 and key sk_live_AbCdEf1234567890";
        let redacted = pii::redact_pii(line);
        assert!(!redacted.contains("+14155550123"));
        assert!(!redacted.contains("alice@example.com"));
        assert!(!redacted.contains("eyJhbGci"));
        assert!(!redacted.contains("sk_live_"));
        assert!(redacted.contains("[REDACTED_PHONE]"));
        assert!(redacted.contains("[REDACTED_EMAIL]"));
        assert!(redacted.contains("Bearer [REDACTED]"));
        assert!(redacted.contains("[REDACTED_KEY]"));
    }

    #[test]
    fn rate_limiter_window_and_eviction() {
        let mut store = ratelimit::FixedWindowStore::new(2);
        assert_eq!(store.hit("a", 1000.0, 100.0), (1, 1100.0));
        assert_eq!(store.hit("a", 1000.0, 200.0), (2, 1100.0));
        assert_eq!(store.hit("b", 1000.0, 200.0), (1, 1200.0));
        assert_eq!(store.hit("c", 1000.0, 200.0), (1, 1200.0));
        assert_eq!(store.len(), 2);
        assert_eq!(store.hit("c", 1000.0, 1300.0), (1, 2300.0));
    }
}
