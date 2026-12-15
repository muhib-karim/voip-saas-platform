#[inline]
fn is_email_local(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'%' | b'+' | b'-')
}

#[inline]
fn is_domain_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'.' || b == b'-'
}

#[inline]
fn is_jwt_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

#[inline]
fn is_key_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn match_secret_prefix(bytes: &[u8], i: usize) -> Option<usize> {
    const PREFIXES: &[&[u8]] = &[
        b"sk_live_", b"sk_test_", b"rk_live_", b"rk_test_", b"pk_live_", b"pk_test_", b"whsec_",
    ];
    if i > 0 && is_key_char(bytes[i - 1]) {
        return None;
    }
    for &p in PREFIXES {
        if bytes[i..].starts_with(p) {
            let mut j = i + p.len();
            while j < bytes.len() && is_key_char(bytes[j]) {
                j += 1;
            }
            if j - (i + p.len()) >= 8 {
                return Some(j);
            }
        }
    }
    None
}

fn match_bearer_token(bytes: &[u8], i: usize) -> Option<usize> {
    // Case-insensitive "Bearer "
    if i + 7 >= bytes.len() {
        return None;
    }
    if !bytes[i..i + 6].eq_ignore_ascii_case(b"bearer") || bytes[i + 6] != b' ' {
        return None;
    }
    if i > 0 && bytes[i - 1].is_ascii_alphanumeric() {
        return None;
    }
    let mut j = i + 7;
    while j < bytes.len() && bytes[j] == b' ' {
        j += 1;
    }
    let tok_start = j;
    let mut dots = 0usize;
    while j < bytes.len() && (is_jwt_char(bytes[j]) || bytes[j] == b'.') {
        if bytes[j] == b'.' {
            dots += 1;
        }
        j += 1;
    }
    let tok_len = j - tok_start;
    if (dots == 2 && tok_len >= 20) || tok_len >= 32 {
        Some(j)
    } else {
        None
    }
}

fn match_e164_phone(bytes: &[u8], i: usize) -> Option<usize> {
    if bytes[i] != b'+' {
        return None;
    }
    if i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'+') {
        return None;
    }
    if i + 1 >= bytes.len() || !matches!(bytes[i + 1], b'1'..=b'9') {
        return None;
    }
    let mut j = i + 2;
    while j < bytes.len() && bytes[j].is_ascii_digit() {
        j += 1;
    }
    let digits = j - (i + 1);
    if !(7..=15).contains(&digits) {
        return None;
    }
    if j < bytes.len() && bytes[j].is_ascii_alphanumeric() {
        return None;
    }
    Some(j)
}

fn match_email_at(bytes: &[u8], start: usize) -> Option<usize> {
    if !is_email_local(bytes[start]) || bytes[start] == b'.' {
        return None;
    }
    if start > 0 && is_email_local(bytes[start - 1]) {
        return None;
    }
    let mut i = start;
    while i < bytes.len() && is_email_local(bytes[i]) {
        i += 1;
    }
    if i == start || i >= bytes.len() || bytes[i] != b'@' {
        return None;
    }
    let dom_start = i + 1;
    let mut j = dom_start;
    while j < bytes.len() && is_domain_char(bytes[j]) {
        j += 1;
    }
    // Trim trailing dots (sentence punctuation like "user@example.com.")
    while j > dom_start && bytes[j - 1] == b'.' {
        j -= 1;
    }
    if !bytes[dom_start..j].contains(&b'.') {
        return None;
    }
    let dom = &bytes[dom_start..j];
    if dom.is_empty() || dom[0] == b'.' || dom[0] == b'-' || dom[dom.len() - 1] == b'-' {
        return None;
    }
    // TLD >= 2 ASCII letters and no empty labels
    let mut labels = dom.split(|&b| b == b'.');
    let mut label_count = 0usize;
    let mut last_label: &[u8] = &[];
    for lbl in &mut labels {
        if lbl.is_empty() {
            return None;
        }
        label_count += 1;
        last_label = lbl;
    }
    if label_count < 2 || last_label.len() < 2 || !last_label.iter().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    Some(j)
}

/// Linear-time single-pass PII & secret redactor for VoIP structured logs.
pub fn redact_pii(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out: Option<String> = None;
    let mut last_copy = 0usize;
    let mut i = 0usize;

    while i < len {
        let b = bytes[i];
        let replacement: Option<(usize, &str)> = if b == b'B' || b == b'b' {
            match_bearer_token(bytes, i).map(|end| (end, "Bearer [REDACTED]"))
        } else if matches!(b, b's' | b'r' | b'p' | b'w') {
            match_secret_prefix(bytes, i)
                .map(|end| (end, "[REDACTED_KEY]"))
                .or_else(|| match_email_at(bytes, i).map(|end| (end, "[REDACTED_EMAIL]")))
        } else if b == b'+' {
            match_e164_phone(bytes, i).map(|end| (end, "[REDACTED_PHONE]"))
        } else if is_email_local(b) && b != b'.' {
            match_email_at(bytes, i).map(|end| (end, "[REDACTED_EMAIL]"))
        } else {
            None
        };

        if let Some((end, repl)) = replacement {
            let buf = out.get_or_insert_with(|| String::with_capacity(len));
            buf.push_str(&input[last_copy..i]);
            buf.push_str(repl);
            last_copy = end;
            i = end;
        } else {
            // Advance one UTF-8 scalar safely
            if b < 0x80 {
                i += 1;
            } else {
                let c = input[i..].chars().next().unwrap();
                i += c.len_utf8();
            }
        }
    }

    match out {
        Some(mut buf) => {
            buf.push_str(&input[last_copy..]);
            buf
        }
        None => input.to_string(),
    }
}
