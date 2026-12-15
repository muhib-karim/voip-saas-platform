use hmac::{Hmac, Mac};
use sha2::Sha256;
use subtle::ConstantTimeEq;

type HmacSha256 = Hmac<Sha256>;

fn decode_hex_32(hex: &str) -> Option<[u8; 32]> {
    let bytes = hex.as_bytes();
    if bytes.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        let hi = hex_nibble(bytes[i * 2])?;
        let lo = hex_nibble(bytes[i * 2 + 1])?;
        out[i] = (hi << 4) | lo;
    }
    Some(out)
}

#[inline]
fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[inline]
fn verify_with_mac(
    base_mac: &HmacSha256,
    payload: &[u8],
    sig_header: &str,
    now_sec: i64,
    tolerance_sec: i64,
) -> bool {
    if sig_header.is_empty() || tolerance_sec < 0 {
        return false;
    }

    let mut ts_str: Option<&str> = None;
    let mut v1_sigs = [[0u8; 32]; 4];
    let mut v1_count = 0usize;
    let mut extra_sigs: Vec<[u8; 32]> = Vec::new();

    for part in sig_header.split(',') {
        let part = part.trim();
        if let Some((k, v)) = part.split_once('=') {
            let k = k.trim();
            let v = v.trim();
            if k == "t" {
                if ts_str.is_none() {
                    ts_str = Some(v);
                }
            } else if k == "v1" {
                if let Some(decoded) = decode_hex_32(v) {
                    if v1_count < 4 {
                        v1_sigs[v1_count] = decoded;
                        v1_count += 1;
                    } else {
                        extra_sigs.push(decoded);
                    }
                }
            }
        }
    }

    let Some(ts_raw) = ts_str else {
        return false;
    };
    if v1_count == 0 || ts_raw.is_empty() || !ts_raw.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(ts) = ts_raw.parse::<i64>() else {
        return false;
    };
    if (now_sec - ts).abs() > tolerance_sec {
        return false;
    }

    let mut mac = base_mac.clone();
    mac.update(ts_raw.as_bytes());
    mac.update(b".");
    mac.update(payload);
    let expected = mac.finalize().into_bytes();

    let mut matched = subtle::Choice::from(0u8);
    for sig in &v1_sigs[..v1_count] {
        matched |= expected.as_slice().ct_eq(sig.as_slice());
    }
    for sig in &extra_sigs {
        matched |= expected.as_slice().ct_eq(sig.as_slice());
    }
    bool::from(matched)
}

pub fn verify_stripe_hmac(
    payload: &[u8],
    sig_header: &str,
    secret: &str,
    now_sec: i64,
    tolerance_sec: i64,
) -> bool {
    if secret.is_empty() {
        return false;
    }
    let Ok(base_mac) = HmacSha256::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    verify_with_mac(&base_mac, payload, sig_header, now_sec, tolerance_sec)
}

pub fn verify_stripe_hmac_batch_slices(
    payloads: &[&[u8]],
    sig_headers: &[String],
    secret: &str,
    now_sec: i64,
    tolerance_sec: i64,
) -> Vec<u8> {
    let n = payloads.len().min(sig_headers.len());
    let mut out = vec![0u8; n];
    if secret.is_empty() || tolerance_sec < 0 {
        return out;
    }
    let Ok(base_mac) = HmacSha256::new_from_slice(secret.as_bytes()) else {
        return out;
    };
    for i in 0..n {
        out[i] = u8::from(verify_with_mac(
            &base_mac,
            payloads[i],
            &sig_headers[i],
            now_sec,
            tolerance_sec,
        ));
    }
    out
}
