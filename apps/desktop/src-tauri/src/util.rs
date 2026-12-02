//! Small helpers several modules share.

use std::time::{SystemTime, UNIX_EPOCH};

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Seconds since the Unix epoch, as commits and an agent's records have
/// their times.
pub fn now_secs() -> i64 {
    (now_ms() / 1000) as i64
}

/// `bytes` random bytes as hex: twice as many digits.
pub fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).expect("the system has randomness");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}
