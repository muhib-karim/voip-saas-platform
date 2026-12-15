pub struct CdrBatchSummary {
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
    pub costs_cents: Vec<f64>,
}

/// Rates and aggregates a batch of CDRs in one pass using integer-cent rounding and O(N) quickselect P95.
/// directions: 0 = inbound, 1 = outbound
/// statuses: 0=initiated, 1=ringing, 2=answered, 3=completed, 4=missed, 5=busy, 6=failed
pub fn rate_and_aggregate(
    start_ms: &[f64],
    end_ms: &[f64],
    directions: &[u8],
    statuses: &[u8],
    rates_cents_per_min: &[f64],
    increments_sec: &[u32],
) -> CdrBatchSummary {
    let n = start_ms
        .len()
        .min(end_ms.len())
        .min(directions.len())
        .min(statuses.len())
        .min(rates_cents_per_min.len())
        .min(increments_sec.len());

    let mut costs_cents = Vec::with_capacity(n);
    let mut durations = Vec::with_capacity(n);

    let mut answered_calls = 0u32;
    let mut inbound_calls = 0u32;
    let mut outbound_calls = 0u32;
    let mut missed_calls = 0u32;
    let mut busy_calls = 0u32;
    let mut failed_calls = 0u32;
    let mut total_duration_sec = 0u64;
    let mut total_cost_cents = 0.0f64;

    for i in 0..n {
        let s = start_ms[i];
        let e = end_ms[i];
        let dur = if s.is_finite() && e.is_finite() && e > s {
            ((e - s) / 1000.0).floor() as u64
        } else {
            0
        };
        durations.push(dur);
        total_duration_sec = total_duration_sec.saturating_add(dur);

        let dir = directions[i];
        if dir == 0 {
            inbound_calls += 1;
        } else {
            outbound_calls += 1;
        }

        let st = statuses[i];
        match st {
            2 | 3 => answered_calls += 1,
            4 => missed_calls += 1,
            5 => busy_calls += 1,
            6 => failed_calls += 1,
            _ => {}
        }

        let cost = if dir == 0 || dur == 0 {
            0.0
        } else {
            let inc = (increments_sec[i].max(1)) as u64;
            let billable = dur.div_ceil(inc) * inc;
            let rate = rates_cents_per_min[i];
            if rate.is_finite() && rate > 0.0 {
                // JS Math.round(x) === (x + 0.5).floor() for non-negative values
                ((billable as f64 / 60.0) * rate + 0.5).floor()
            } else {
                0.0
            }
        };
        total_cost_cents += cost;
        costs_cents.push(cost);
    }

    let average_duration_sec = if n > 0 {
        (total_duration_sec as f64 / n as f64 + 0.5).floor()
    } else {
        0.0
    };

    let p95_duration_sec = if n == 0 {
        0.0
    } else {
        let target = ((n - 1) * 95) / 100;
        let (_, nth, _) = durations.select_nth_unstable(target);
        *nth as f64
    };

    CdrBatchSummary {
        total_calls: n as u32,
        answered_calls,
        inbound_calls,
        outbound_calls,
        missed_calls,
        busy_calls,
        failed_calls,
        total_duration_sec: total_duration_sec as f64,
        total_cost_cents,
        average_duration_sec,
        p95_duration_sec,
        costs_cents,
    }
}
