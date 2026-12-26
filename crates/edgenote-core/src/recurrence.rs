//! Recurrence date calculation supporting daily, weekdays, weekly (multi-day),
//! and monthly (with short-month clamping such as Jan 31 -> Feb 28/29 -> Mar 31).

use chrono::{Datelike, Duration, NaiveDate, Weekday};

use crate::model::{EdgeNoteError, RecurrenceFreq, RecurrenceRule, Result};

/// Parses a strict `YYYY-MM-DD` string into a `NaiveDate`.
pub fn parse_ymd(ymd: &str) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(ymd, "%Y-%m-%d").map_err(|_| {
        EdgeNoteError::InvalidInput(format!("invalid date format (expected YYYY-MM-DD): {ymd}"))
    })
}

/// Returns the number of days in `(year, month)` accounting for leap years.
pub fn days_in_month(year: i32, month: u32) -> u32 {
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(next_year, next_month, 1)
        .and_then(|d| d.pred_opt())
        .map(|d| d.day())
        .unwrap_or(28)
}

/// Advances `(year, month)` by one calendar month.
fn next_year_month(year: i32, month: u32) -> (i32, u32) {
    if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    }
}

/// Computes the next occurrence strictly after `max(base_ymd, today_ymd)`.
///
/// - `daily`: next calendar day.
/// - `weekdays`: next Monday–Friday.
/// - `weekly`: next date matching one of `rule.weekdays` (`0=Sun..6=Sat`),
///   defaulting to the weekday of `base_ymd` when omitted/empty.
/// - `monthly`: next date matching `rule.day_of_month` (1..=31, defaulting to
///   `base_ymd`'s day of month), clamped to the last valid day of short months.
pub fn next_occurrence_date(
    base_ymd: &str,
    rule: &RecurrenceRule,
    today_ymd: &str,
) -> Result<String> {
    let base = parse_ymd(base_ymd)?;
    let today = parse_ymd(today_ymd)?;
    let anchor = if base > today { base } else { today };

    let next = match rule.freq {
        RecurrenceFreq::Daily => anchor + Duration::days(1),
        RecurrenceFreq::Weekdays => {
            let mut candidate = anchor + Duration::days(1);
            while matches!(candidate.weekday(), Weekday::Sat | Weekday::Sun) {
                candidate += Duration::days(1);
            }
            candidate
        }
        RecurrenceFreq::Weekly => {
            let mut targets: Vec<u8> = rule
                .weekdays
                .clone()
                .unwrap_or_default()
                .into_iter()
                .filter(|d| *d <= 6)
                .collect();
            if targets.is_empty() {
                targets.push(base.weekday().num_days_from_sunday() as u8);
            }
            targets.sort_unstable();
            targets.dedup();

            let mut found = anchor + Duration::days(7);
            for offset in 1..=7 {
                let candidate = anchor + Duration::days(offset);
                let dow = candidate.weekday().num_days_from_sunday() as u8;
                if targets.contains(&dow) {
                    found = candidate;
                    break;
                }
            }
            found
        }
        RecurrenceFreq::Monthly => {
            let target_day = rule
                .day_of_month
                .unwrap_or(base.day() as u8)
                .clamp(1, 31) as u32;

            let (mut y, mut m) = (anchor.year(), anchor.month());
            let mut day = target_day.min(days_in_month(y, m));
            let mut candidate = NaiveDate::from_ymd_opt(y, m, day)
                .ok_or_else(|| EdgeNoteError::InvalidInput("invalid monthly date".to_string()))?;

            if candidate <= anchor {
                (y, m) = next_year_month(y, m);
                day = target_day.min(days_in_month(y, m));
                candidate = NaiveDate::from_ymd_opt(y, m, day).ok_or_else(|| {
                    EdgeNoteError::InvalidInput("invalid next monthly date".to_string())
                })?;
            }
            candidate
        }
    };

    Ok(next.format("%Y-%m-%d").to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daily_advances_past_today_when_overdue() {
        let rule = RecurrenceRule {
            freq: RecurrenceFreq::Daily,
            weekdays: None,
            day_of_month: None,
        };
        assert_eq!(
            next_occurrence_date("2026-12-26", &rule, "2026-12-26").unwrap(),
            "2026-12-27"
        );
        // Overdue task completed today schedules for tomorrow, not yesterday.
        assert_eq!(
            next_occurrence_date("2026-12-20", &rule, "2026-12-26").unwrap(),
            "2026-12-27"
        );
        // Early completion schedules strictly after future base date.
        assert_eq!(
            next_occurrence_date("2026-12-31", &rule, "2026-12-26").unwrap(),
            "2027-01-01"
        );
    }

    #[test]
    fn weekdays_skips_weekend() {
        let rule = RecurrenceRule {
            freq: RecurrenceFreq::Weekdays,
            weekdays: None,
            day_of_month: None,
        };
        // 2026-12-25 is Friday -> Monday 2026-12-28.
        assert_eq!(
            next_occurrence_date("2026-12-25", &rule, "2026-12-25").unwrap(),
            "2026-12-28"
        );
        // 2026-12-26 is Saturday -> Monday 2026-12-28.
        assert_eq!(
            next_occurrence_date("2026-12-26", &rule, "2026-12-26").unwrap(),
            "2026-12-28"
        );
        // 2026-12-28 is Monday -> Tuesday 2026-12-29.
        assert_eq!(
            next_occurrence_date("2026-12-28", &rule, "2026-12-28").unwrap(),
            "2026-12-29"
        );
    }

    #[test]
    fn weekly_supports_multi_weekday_and_fallback() {
        // 2026-12-26 is Saturday (6). Target Mon(1), Wed(3), Fri(5).
        let rule = RecurrenceRule {
            freq: RecurrenceFreq::Weekly,
            weekdays: Some(vec![1, 3, 5]),
            day_of_month: None,
        };
        assert_eq!(
            next_occurrence_date("2026-12-26", &rule, "2026-12-26").unwrap(),
            "2026-12-28"
        );
        // From Mon 2026-12-28 -> Wed 2026-12-30.
        assert_eq!(
            next_occurrence_date("2026-12-28", &rule, "2026-12-28").unwrap(),
            "2026-12-30"
        );
        // Empty weekdays defaults to base date's weekday (Saturday -> next Saturday).
        let fallback = RecurrenceRule {
            freq: RecurrenceFreq::Weekly,
            weekdays: None,
            day_of_month: None,
        };
        assert_eq!(
            next_occurrence_date("2026-12-26", &fallback, "2026-12-26").unwrap(),
            "2027-01-02"
        );
    }

    #[test]
    fn monthly_clamps_jan_31_for_common_and_leap_years() {
        let rule = RecurrenceRule {
            freq: RecurrenceFreq::Monthly,
            weekdays: None,
            day_of_month: Some(31),
        };
        // Non-leap year 2026: Jan 31 -> Feb 28 -> Mar 31 -> Apr 30.
        assert_eq!(
            next_occurrence_date("2026-01-31", &rule, "2026-01-31").unwrap(),
            "2026-02-28"
        );
        assert_eq!(
            next_occurrence_date("2026-02-28", &rule, "2026-02-28").unwrap(),
            "2026-03-31"
        );
        assert_eq!(
            next_occurrence_date("2026-03-31", &rule, "2026-03-31").unwrap(),
            "2026-04-30"
        );
        // Leap year 2028: Jan 31 -> Feb 29 -> Mar 31.
        assert_eq!(
            next_occurrence_date("2028-01-31", &rule, "2028-01-31").unwrap(),
            "2028-02-29"
        );
        assert_eq!(
            next_occurrence_date("2028-02-29", &rule, "2028-02-29").unwrap(),
            "2028-03-31"
        );
        // Year rollover: Dec 31 -> Jan 31 next year.
        assert_eq!(
            next_occurrence_date("2026-12-31", &rule, "2026-12-31").unwrap(),
            "2027-01-31"
        );
    }

    #[test]
    fn monthly_mid_month_overdue_lands_on_current_month_slot() {
        let rule = RecurrenceRule {
            freq: RecurrenceFreq::Monthly,
            weekdays: None,
            day_of_month: Some(15),
        };
        assert_eq!(
            next_occurrence_date("2026-01-15", &rule, "2026-02-10").unwrap(),
            "2026-02-15"
        );
        assert_eq!(
            next_occurrence_date("2026-01-15", &rule, "2026-02-15").unwrap(),
            "2026-03-15"
        );
    }
}
