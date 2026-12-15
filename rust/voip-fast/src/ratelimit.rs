use rustc_hash::FxHashMap;

struct Entry {
    count: u32,
    reset_at: f64,
    seq: u64,
}

/// Bounded in-process fixed-window rate-limit store matching JS memoryStore semantics.
pub struct FixedWindowStore {
    max_keys: usize,
    seq: u64,
    entries: FxHashMap<String, Entry>,
}

impl FixedWindowStore {
    pub fn new(max_keys: usize) -> Self {
        Self {
            max_keys: max_keys.max(1),
            seq: 0,
            entries: FxHashMap::default(),
        }
    }

    fn prune(&mut self, now_ms: f64) {
        self.entries.retain(|_, v| v.reset_at > now_ms);
        if self.entries.len() >= self.max_keys {
            let to_drop = self.entries.len() - self.max_keys + 1;
            let mut by_seq: Vec<(u64, String)> = self
                .entries
                .iter()
                .map(|(k, v)| (v.seq, k.clone()))
                .collect();
            by_seq.select_nth_unstable_by_key(to_drop.saturating_sub(1), |x| x.0);
            for (_, k) in by_seq.into_iter().take(to_drop) {
                self.entries.remove(&k);
            }
        }
    }

    #[inline]
    pub fn hit(&mut self, key: &str, window_ms: f64, now_ms: f64) -> (u32, f64) {
        if let Some(entry) = self.entries.get_mut(key) {
            if entry.reset_at > now_ms {
                entry.count = entry.count.saturating_add(1);
                return (entry.count, entry.reset_at);
            }
        }

        if self.entries.len() >= self.max_keys {
            self.prune(now_ms);
        }
        self.seq = self.seq.wrapping_add(1);
        let reset_at = now_ms + window_ms;
        if let Some(entry) = self.entries.get_mut(key) {
            entry.count = 1;
            entry.reset_at = reset_at;
            entry.seq = self.seq;
        } else {
            self.entries.insert(
                key.to_string(),
                Entry {
                    count: 1,
                    reset_at,
                    seq: self.seq,
                },
            );
        }
        (1, reset_at)
    }

    pub fn hit_batch_newline(&mut self, joined: &str, window_ms: f64, now_ms: f64) -> Vec<u32> {
        if joined.is_empty() {
            return Vec::new();
        }
        let mut counts = Vec::with_capacity(joined.len() / 16 + 1);
        for raw in joined.split('\n') {
            let key = raw.strip_suffix('\r').unwrap_or(raw);
            let (c, _) = self.hit(key, window_ms, now_ms);
            counts.push(c);
        }
        counts
    }

    pub fn reset(&mut self) {
        self.entries.clear();
        self.seq = 0;
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}
