const EMPTY_CHILD: u32 = u32::MAX;

/// Flat 10-way radix trie for O(L) (L <= 15) E.164 longest-prefix dial-plan routing.
pub struct DialPlanTrie {
    children: Vec<[u32; 10]>,
    route_ids: Vec<i32>,
}

impl DialPlanTrie {
    pub fn from_prefixes(prefixes: &[String]) -> Self {
        let mut children = Vec::with_capacity(prefixes.len().saturating_mul(2).max(16));
        let mut route_ids = Vec::with_capacity(prefixes.len().saturating_mul(2).max(16));
        children.push([EMPTY_CHILD; 10]);
        route_ids.push(-1);

        for (idx, raw) in prefixes.iter().enumerate() {
            let bytes = raw.as_bytes();
            let start = usize::from(bytes.first() == Some(&b'+'));
            let mut node = 0usize;
            let mut valid = false;
            let mut bad = false;
            for &b in &bytes[start..] {
                if !b.is_ascii_digit() {
                    bad = true;
                    break;
                }
                let d = (b - b'0') as usize;
                valid = true;
                let next = children[node][d];
                if next == EMPTY_CHILD {
                    let new_id = children.len() as u32;
                    children[node][d] = new_id;
                    children.push([EMPTY_CHILD; 10]);
                    route_ids.push(-1);
                    node = new_id as usize;
                } else {
                    node = next as usize;
                }
            }
            if valid && !bad {
                route_ids[node] = idx as i32;
            }
        }

        Self { children, route_ids }
    }

    #[inline]
    pub fn resolve_bytes(&self, raw: &[u8]) -> i32 {
        let start = usize::from(raw.first() == Some(&b'+'));
        let mut node = 0usize;
        let mut best = self.route_ids[0];
        for &b in &raw[start..] {
            if !b.is_ascii_digit() {
                break;
            }
            let d = (b - b'0') as usize;
            let next = self.children[node][d];
            if next == EMPTY_CHILD {
                break;
            }
            node = next as usize;
            let rid = self.route_ids[node];
            if rid >= 0 {
                best = rid;
            }
        }
        best
    }

    pub fn resolve_batch(&self, numbers: &[String]) -> Vec<i32> {
        let mut out = Vec::with_capacity(numbers.len());
        for num in numbers {
            out.push(self.resolve_bytes(num.as_bytes()));
        }
        out
    }

    pub fn resolve_batch_newline(&self, joined: &str) -> Vec<i32> {
        if joined.is_empty() {
            return Vec::new();
        }
        joined
            .as_bytes()
            .split(|&b| b == b'\n')
            .map(|line| {
                let trimmed = line.strip_suffix(b"\r").unwrap_or(line);
                self.resolve_bytes(trimmed)
            })
            .collect()
    }
}
