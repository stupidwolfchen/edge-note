//! Daily and weekly report generation in Markdown or plain text, formatted
//! cleanly for direct pasting into Lark, DingTalk, Slack, or email.

use crate::model::{ReportFormat, Result, Task, TaskStatus};
use crate::recurrence::parse_ymd;

fn date_prefix(ts: &str) -> Option<&str> {
    if ts.len() >= 10 && ts.as_bytes()[4] == b'-' && ts.as_bytes()[7] == b'-' {
        Some(&ts[..10])
    } else {
        None
    }
}

fn in_range(date_opt: Option<&str>, start: &str, end: &str) -> bool {
    match date_opt {
        Some(d) => d >= start && d <= end,
        None => false,
    }
}

fn format_task_meta(task: &Task) -> String {
    let mut parts = Vec::new();
    if !task.tags.is_empty() {
        parts.push(
            task.tags
                .iter()
                .map(|t| format!("#{t}"))
                .collect::<Vec<_>>()
                .join(" "),
        );
    }
    if task.focused_sec >= 60 {
        parts.push(format!("{}m", task.focused_sec / 60));
    }
    if !task.subtasks.is_empty() {
        let done = task.subtasks.iter().filter(|s| s.done).count();
        parts.push(format!("{done}/{}", task.subtasks.len()));
    }
    if parts.is_empty() {
        String::new()
    } else {
        format!(" ({})", parts.join(" · "))
    }
}

/// Generates a clean Markdown or Plain-Text daily/weekly summary for tasks in `[start_date, end_date]`.
pub fn generate_report(
    tasks: &[Task],
    start_date: &str,
    end_date: &str,
    format: ReportFormat,
) -> Result<String> {
    let start_d = parse_ymd(start_date)?;
    let end_d = parse_ymd(end_date)?;
    let (start, end, span_days) = if start_d <= end_d {
        (start_date, end_date, (end_d - start_d).num_days() + 1)
    } else {
        (end_date, start_date, (start_d - end_d).num_days() + 1)
    };

    let mut done_tasks: Vec<&Task> = Vec::new();
    let mut todo_tasks: Vec<&Task> = Vec::new();
    let mut dropped_tasks: Vec<&Task> = Vec::new();

    for task in tasks {
        if task.deleted_at.is_some() {
            continue;
        }
        match task.status {
            TaskStatus::Done => {
                let d = task
                    .completed_at
                    .as_deref()
                    .and_then(date_prefix)
                    .or(task.scheduled_date.as_deref());
                if in_range(d, start, end) {
                    done_tasks.push(task);
                }
            }
            TaskStatus::Todo => {
                if in_range(task.scheduled_date.as_deref(), start, end) {
                    todo_tasks.push(task);
                }
            }
            TaskStatus::Dropped => {
                let d = task
                    .scheduled_date
                    .as_deref()
                    .or_else(|| date_prefix(&task.updated_at));
                if in_range(d, start, end) {
                    dropped_tasks.push(task);
                }
            }
        }
    }

    done_tasks.sort_by(|a, b| {
        a.completed_at
            .cmp(&b.completed_at)
            .then_with(|| a.sort_order.partial_cmp(&b.sort_order).unwrap_or(std::cmp::Ordering::Equal))
    });
    todo_tasks.sort_by(|a, b| {
        a.scheduled_date
            .cmp(&b.scheduled_date)
            .then_with(|| a.sort_order.partial_cmp(&b.sort_order).unwrap_or(std::cmp::Ordering::Equal))
    });
    dropped_tasks.sort_by(|a, b| a.scheduled_date.cmp(&b.scheduled_date));

    let total_focus_min: u64 = done_tasks
        .iter()
        .chain(todo_tasks.iter())
        .map(|t| t.focused_sec)
        .sum::<u64>()
        / 60;

    let heading = if start == end {
        format!("日报（{start}）")
    } else if span_days <= 8 {
        format!("周报（{start} ~ {end}）")
    } else {
        format!("阶段报告（{start} ~ {end}）")
    };

    let mut summary_parts = vec![
        format!("完成 {} 项", done_tasks.len()),
        format!("待推进 {} 项", todo_tasks.len()),
    ];
    if !dropped_tasks.is_empty() {
        summary_parts.push(format!("已放弃 {} 项", dropped_tasks.len()));
    }
    if total_focus_min > 0 {
        summary_parts.push(format!("总专注 {total_focus_min} 分钟"));
    }
    let summary_line = summary_parts.join(" · ");

    let mut lines = Vec::new();
    match format {
        ReportFormat::Markdown => {
            lines.push(format!("## {heading}"));
            lines.push(summary_line);
            lines.push(String::new());

            if done_tasks.is_empty() && todo_tasks.is_empty() && dropped_tasks.is_empty() {
                lines.push("暂无该时段内的任务记录。".to_string());
            } else {
                if !done_tasks.is_empty() {
                    lines.push(format!("### 已完成 ({})", done_tasks.len()));
                    for t in &done_tasks {
                        lines.push(format!("- [x] {}{}", t.title, format_task_meta(t)));
                    }
                    lines.push(String::new());
                }
                if !todo_tasks.is_empty() {
                    lines.push(format!("### 待推进 ({})", todo_tasks.len()));
                    for t in &todo_tasks {
                        lines.push(format!("- [ ] {}{}", t.title, format_task_meta(t)));
                    }
                    lines.push(String::new());
                }
                if !dropped_tasks.is_empty() {
                    lines.push(format!("### 已放弃 ({})", dropped_tasks.len()));
                    for t in &dropped_tasks {
                        lines.push(format!("- [~] {}{}", t.title, format_task_meta(t)));
                    }
                    lines.push(String::new());
                }
            }
        }
        ReportFormat::Plain => {
            lines.push(heading);
            lines.push(summary_line);
            lines.push(String::new());

            if done_tasks.is_empty() && todo_tasks.is_empty() && dropped_tasks.is_empty() {
                lines.push("暂无该时段内的任务记录。".to_string());
            } else {
                if !done_tasks.is_empty() {
                    lines.push(format!("已完成 ({}):", done_tasks.len()));
                    for (i, t) in done_tasks.iter().enumerate() {
                        lines.push(format!("{}. {}{}", i + 1, t.title, format_task_meta(t)));
                    }
                    lines.push(String::new());
                }
                if !todo_tasks.is_empty() {
                    lines.push(format!("待推进 ({}):", todo_tasks.len()));
                    for (i, t) in todo_tasks.iter().enumerate() {
                        lines.push(format!("{}. {}{}", i + 1, t.title, format_task_meta(t)));
                    }
                    lines.push(String::new());
                }
                if !dropped_tasks.is_empty() {
                    lines.push(format!("已放弃 ({}):", dropped_tasks.len()));
                    for (i, t) in dropped_tasks.iter().enumerate() {
                        lines.push(format!("{}. {}{}", i + 1, t.title, format_task_meta(t)));
                    }
                    lines.push(String::new());
                }
            }
        }
    }

    Ok(lines.join("\n").trim_end().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Subtask, TaskBucket, TaskPriority};
    use std::collections::BTreeMap;

    fn make_task(
        id: &str,
        title: &str,
        status: TaskStatus,
        scheduled_date: Option<&str>,
        completed_at: Option<&str>,
        tags: Vec<&str>,
        focused_sec: u64,
    ) -> Task {
        Task {
            id: id.to_string(),
            title: title.to_string(),
            notes: None,
            status,
            bucket: TaskBucket::Scheduled,
            scheduled_date: scheduled_date.map(str::to_string),
            due_time: None,
            priority: TaskPriority::Normal,
            tags: tags.into_iter().map(str::to_string).collect(),
            recurrence: None,
            subtasks: vec![Subtask {
                id: "s1".to_string(),
                title: "step 1".to_string(),
                done: status == TaskStatus::Done,
                sort_order: 0.0,
                updated_at: "2026-12-26T02:00:00.000Z".to_string(),
            }],
            pinned_sticky: false,
            focused_sec,
            source_note_id: None,
            sort_order: 0.0,
            completed_at: completed_at.map(str::to_string),
            created_at: "2026-12-26T01:00:00.000Z".to_string(),
            updated_at: "2026-12-26T02:00:00.000Z".to_string(),
            deleted_at: None,
            device_id: "dev".to_string(),
            field_updated_at: BTreeMap::new(),
        }
    }

    #[test]
    fn generates_markdown_daily_and_plain_weekly_reports() {
        let mut deleted = make_task(
            "t-del",
            "Should not appear",
            TaskStatus::Done,
            Some("2026-12-26"),
            Some("2026-12-26T03:00:00.000Z"),
            vec![],
            0,
        );
        deleted.deleted_at = Some("2026-12-26T04:00:00.000Z".to_string());

        let tasks = vec![
            make_task(
                "t-1",
                "评审 Q2 产品原型",
                TaskStatus::Done,
                Some("2026-12-26"),
                Some("2026-12-26T06:00:00.000Z"),
                vec!["工作"],
                1800,
            ),
            make_task(
                "t-2",
                "整理客户访谈纪要",
                TaskStatus::Todo,
                Some("2026-12-26"),
                None,
                vec!["产品"],
                600,
            ),
            make_task(
                "t-3",
                "上周已完成",
                TaskStatus::Done,
                Some("2026-12-10"),
                Some("2026-12-10T06:00:00.000Z"),
                vec![],
                0,
            ),
            deleted,
        ];

        let md = generate_report(&tasks, "2026-12-26", "2026-12-26", ReportFormat::Markdown)
            .unwrap();
        assert!(md.contains("## 日报（2026-12-26）"));
        assert!(md.contains("完成 1 项 · 待推进 1 项 · 总专注 40 分钟"));
        assert!(md.contains("- [x] 评审 Q2 产品原型 (#工作 · 30m · 1/1)"));
        assert!(md.contains("- [ ] 整理客户访谈纪要 (#产品 · 10m · 0/1)"));
        assert!(!md.contains("Should not appear"));
        assert!(!md.contains("上周已完成"));

        let plain =
            generate_report(&tasks, "2026-12-21", "2026-12-27", ReportFormat::Plain).unwrap();
        assert!(plain.contains("周报（2026-12-21 ~ 2026-12-27）"));
        assert!(!plain.contains("##"));
        assert!(!plain.contains("[x]"));
        assert!(plain.contains("1. 评审 Q2 产品原型"));
    }
}
