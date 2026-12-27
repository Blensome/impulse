#![expect(clippy::disallowed_methods, reason = "the zone is known here")]

use std::sync::LazyLock;

use chrono::{DateTime, FixedOffset, Local, MappedLocalTime, TimeDelta, TimeZone, Utc};

// Asked at noon: no zone moves its clocks then, and a skipped hour is `None` too.
static ZONE_KNOWN: LazyLock<bool> = LazyLock::new(|| {
    let noon = DateTime::UNIX_EPOCH.naive_utc() + TimeDelta::hours(12);
    !matches!(Local.offset_from_local_datetime(&noon), MappedLocalTime::None)
});

/// `at` on this PC's clock; in UTC where Wine cannot name the time zone, which chrono's `Local` answers with a panic.
pub fn local(at: DateTime<Utc>) -> DateTime<FixedOffset> {
    on_clock(at, *ZONE_KNOWN)
}

fn on_clock(at: DateTime<Utc>, zone_known: bool) -> DateTime<FixedOffset> {
    if zone_known { at.with_timezone(&Local).fixed_offset() } else { at.fixed_offset() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unknown_time_zone_reads_as_utc() {
        let at = DateTime::from_timestamp(1_798_000_000, 0).unwrap();
        assert_eq!(on_clock(at, false).offset().local_minus_utc(), 0);
        assert_eq!(local(at), at);
        assert_eq!(local(at).naive_local(), at.with_timezone(&Local).naive_local());
    }
}
