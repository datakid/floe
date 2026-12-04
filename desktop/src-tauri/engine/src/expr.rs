use crate::R;
use polars::prelude::*;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum K {
    Num,
    Text,
    Bool,
    Date,
    Dt,
    Any,
    Null,
}

pub fn kind_of(dt: &DataType) -> K {
    match dt {
        DataType::Boolean => K::Bool,
        DataType::String => K::Text,
        DataType::Date => K::Date,
        DataType::Datetime(_, _) => K::Dt,
        DataType::Null => K::Null,
        d if crate::is_num(d) => K::Num,
        _ => K::Any,
    }
}

pub struct Cx<'a> {
    pub types: &'a HashMap<String, DataType>,
    pub locale: &'a str,
}

const DAY_MS: i64 = 86_400_000;

pub fn trim(e: Expr) -> Expr {
    e.str().replace_all(lit(r"^[\t\n\x0B\x0C\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\t\n\x0B\x0C\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$"), lit(""), false)
}

pub fn is_blank(e: Expr) -> Expr {
    e.map(
        |c: Column| {
            let text = c.as_materialized_series().str()?;
            let out: BooleanChunked = text.iter().map(|v| v.map(|t| t.trim_matches(is_js_space).is_empty())).collect();
            Ok(out.with_name(c.name().clone()).into_column())
        },
        |_, f| Ok(Field::new(f.name().clone(), DataType::Boolean)),
    )
}

pub fn div(a: Expr, b: Expr) -> Expr {
    let guard = a.clone() * lit(0.0);
    a / (b + guard)
}

pub fn dmy(locale: &str) -> bool {
    matches!(locale, "en-GB" | "de-DE" | "fr-FR")
}

pub fn comma_decimal(locale: &str) -> bool {
    matches!(locale, "de-DE" | "fr-FR")
}

fn is_js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

fn parse_shape(cleaned: &str) -> Option<f64> {
    let b = cleaned.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'-' || b[i] == b'+') {
        i += 1;
    }
    let whole = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let whole_digits = i - whole;
    let mut dot = false;
    let mut fraction_digits = 0;
    if i < b.len() && b[i] == b'.' {
        dot = true;
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        fraction_digits = i - start;
    }
    if whole_digits == 0 && !(dot && fraction_digits > 0) {
        return None;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'-' || b[i] == b'+') {
            i += 1;
        }
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == start {
            return None;
        }
    }
    if i != b.len() {
        return None;
    }
    cleaned.parse::<f64>().ok()
}

fn parse_number(raw: &str, comma_decimal: bool) -> Option<f64> {
    let mut t = raw.trim_matches(is_js_space);
    if t.is_empty() {
        return None;
    }
    if t.bytes().all(|b| matches!(b, b'0'..=b'9' | b'.' | b'-' | b'+' | b'e' | b'E')) && !(comma_decimal && t.contains('.')) {
        return parse_shape(t);
    }
    let mut negative = false;
    let mut percent = false;
    if t.len() >= 2 && t.starts_with('(') && t.ends_with(')') && !t[1..t.len() - 1].contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        negative = true;
        t = &t[1..t.len() - 1];
    }
    if t.ends_with('%') {
        percent = true;
        t = &t[..t.len() - 1];
    }
    let mut cleaned = String::with_capacity(t.len());
    let mut comma_seen = false;
    for c in t.chars() {
        if is_js_space(c) || matches!(c, '$' | '€' | '£' | '¥') {
            continue;
        }
        if comma_decimal {
            match c {
                '.' => {}
                ',' if !comma_seen => {
                    comma_seen = true;
                    cleaned.push('.');
                }
                _ => cleaned.push(c),
            }
        } else if c != ',' {
            cleaned.push(c);
        }
    }
    let x = parse_shape(&cleaned)?;
    let x = if negative { -x } else { x };
    Some(if percent { x / 100.0 } else { x })
}

pub fn num_from_text(e: Expr, locale: &str) -> Expr {
    let comma = comma_decimal(locale);
    e.map(
        move |c: Column| {
            let text = c.as_materialized_series().str()?;
            let out: Float64Chunked = text.iter().map(|v| v.and_then(|t| parse_number(t, comma))).collect();
            Ok(out.with_name(c.name().clone()).into_column())
        },
        |_, f| Ok(Field::new(f.name().clone(), DataType::Float64)),
    )
}

struct DatePatterns {
    iso: regex::Regex,
    numeric: regex::Regex,
    day_first: regex::Regex,
    month_first: regex::Regex,
}

fn date_patterns() -> &'static DatePatterns {
    static PATTERNS: std::sync::OnceLock<DatePatterns> = std::sync::OnceLock::new();
    PATTERNS.get_or_init(|| DatePatterns {
        iso: regex::Regex::new(r"^([0-9]{4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2})(?:[ T]([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?)?").unwrap(),
        numeric: regex::Regex::new(r"^([0-9]{1,2})[-/.]([0-9]{1,2})[-/.]([0-9]{2,4})(?:[ T]([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?)?$").unwrap(),
        day_first: regex::Regex::new(r"^([0-9]{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ -,]*([0-9]{2,4})$").unwrap(),
        month_first: regex::Regex::new(r"^([A-Za-z]{3})[A-Za-z]*\.? ([0-9]{1,2}),? ([0-9]{4})$").unwrap(),
    })
}

fn month_number(name: &str) -> Option<i64> {
    const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    let lower = name.to_ascii_lowercase();
    MONTHS.iter().position(|m| *m == lower).map(|i| i as i64 + 1)
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

fn make_ms(y: i64, m: i64, d: i64, hh: i64, mm: i64, ss: i64) -> Option<i64> {
    let y = if y < 100 { y + if y < 50 { 2000 } else { 1900 } } else { y };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || d > days_in_month(y, m) {
        return None;
    }
    let days = days_from_civil(y, m, d);
    let ms = days * 86_400_000 + (hh * 3600 + mm * 60 + ss) * 1000;
    if ms.div_euclid(86_400_000) != days {
        return None;
    }
    Some(ms)
}

fn iso_fast(s: &str) -> Option<Option<i64>> {
    let b = s.as_bytes();
    if b.len() < 8 || !b[..4].iter().all(u8::is_ascii_digit) || !matches!(b[4], b'-' | b'/' | b'.') {
        return None;
    }
    let digits = |from: usize| -> (i64, usize) {
        let mut i = from;
        let mut v = 0i64;
        while i < b.len() && i < from + 2 && b[i].is_ascii_digit() {
            v = v * 10 + i64::from(b[i] - b'0');
            i += 1;
        }
        (v, i - from)
    };
    let (m, mn) = digits(5);
    if mn == 0 || 5 + mn >= b.len() || !matches!(b[5 + mn], b'-' | b'/' | b'.') {
        return None;
    }
    let (d, dn) = digits(6 + mn);
    if dn == 0 {
        return None;
    }
    let y = s[..4].parse::<i64>().ok()?;
    let at = 6 + mn + dn;
    if at == b.len() {
        return Some(make_ms(y, m, d, 0, 0, 0));
    }
    if !matches!(b[at], b' ' | b'T') {
        return None;
    }
    let (hh, hn) = digits(at + 1);
    let colon = at + 1 + hn;
    if hn == 0 || colon + 3 > b.len() || b[colon] != b':' || !b[colon + 1].is_ascii_digit() || !b[colon + 2].is_ascii_digit() {
        return None;
    }
    let mm = i64::from(b[colon + 1] - b'0') * 10 + i64::from(b[colon + 2] - b'0');
    let end = colon + 3;
    if end == b.len() {
        return Some(make_ms(y, m, d, hh, mm, 0));
    }
    if b[end] == b':' && end + 3 == b.len() && b[end + 1].is_ascii_digit() && b[end + 2].is_ascii_digit() {
        let ss = i64::from(b[end + 1] - b'0') * 10 + i64::from(b[end + 2] - b'0');
        return Some(make_ms(y, m, d, hh, mm, ss));
    }
    None
}

pub fn parse_text_ms(raw: &str, day_first_locale: bool) -> Option<i64> {
    let s = raw.trim_matches(char::is_whitespace);
    if s.is_empty() {
        return None;
    }
    if let Some(done) = iso_fast(s) {
        return done;
    }
    let n = |c: &regex::Captures, i: usize| c.get(i).map(|g| g.as_str().parse::<i64>().unwrap_or(0)).unwrap_or(0);
    let p = date_patterns();
    if let Some(c) = p.iso.captures(s) {
        return make_ms(n(&c, 1), n(&c, 2), n(&c, 3), n(&c, 4), n(&c, 5), n(&c, 6));
    }
    if let Some(c) = p.numeric.captures(s) {
        let (a, b) = (n(&c, 1), n(&c, 2));
        let (d, m) = if day_first_locale { (a, b) } else { (b, a) };
        return make_ms(n(&c, 3), m, d, n(&c, 4), n(&c, 5), n(&c, 6));
    }
    if let Some(c) = p.day_first.captures(s) {
        let m = month_number(c.get(2).unwrap().as_str())?;
        return make_ms(n(&c, 3), m, n(&c, 1), 0, 0, 0);
    }
    if let Some(c) = p.month_first.captures(s) {
        let m = month_number(c.get(1).unwrap().as_str())?;
        return make_ms(n(&c, 3), m, n(&c, 2), 0, 0, 0);
    }
    None
}

pub fn date_from_text(e: Expr, locale: &str) -> Expr {
    let day_first = dmy(locale);
    e.map(
        move |c: Column| {
            let text = c.as_materialized_series().str()?;
            let out: Int32Chunked = text.iter().map(|v| v.and_then(|t| parse_text_ms(t, day_first)).map(|ms| ms.div_euclid(86_400_000) as i32)).collect();
            Ok(out.with_name(c.name().clone()).into_date().into_column())
        },
        |_, f| Ok(Field::new(f.name().clone(), DataType::Date)),
    )
}

pub fn dt_from_text(e: Expr, locale: &str) -> Expr {
    let day_first = dmy(locale);
    e.map(
        move |c: Column| {
            let text = c.as_materialized_series().str()?;
            let out: Int64Chunked = text.iter().map(|v| v.and_then(|t| parse_text_ms(t, day_first))).collect();
            Ok(out.with_name(c.name().clone()).into_datetime(TimeUnit::Milliseconds, None).into_column())
        },
        |_, f| Ok(Field::new(f.name().clone(), DataType::Datetime(TimeUnit::Milliseconds, None))),
    )
}

pub fn bool_from_text(e: Expr) -> Expr {
    let s = trim(e).str().to_lowercase();
    let any = |words: &[&str]| words.iter().map(|w| s.clone().eq(lit(*w))).reduce(|a, b| a.or(b)).unwrap();
    when(any(&["true", "yes", "y", "1", "wahr", "vrai"]))
        .then(lit(true))
        .when(any(&["false", "no", "n", "0", "falsch", "faux"]))
        .then(lit(false))
        .otherwise(lit(NULL).cast(DataType::Boolean))
}

fn dt_text(e: Expr) -> Expr {
    when(e.clone().eq(e.clone().dt().truncate(lit("1d"))))
        .then(e.clone().dt().strftime("%Y-%m-%d"))
        .otherwise(e.dt().strftime("%Y-%m-%d %H:%M:%S"))
}

fn js_float_text(v: f64, display: bool) -> String {
    if v.is_nan() {
        return "NaN".into();
    }
    if v.is_infinite() {
        return if v > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if display && v.fract() != 0.0 {
        if let Ok(rounded) = format!("{v:.10}").parse::<f64>() {
            return crate::source::js_number(rounded);
        }
    }
    crate::source::js_number(v)
}

fn num_text(e: Expr, display: bool) -> Expr {
    e.map(
        move |c: Column| {
            let s = c.as_materialized_series();
            if s.dtype().is_float() {
                let f = s.cast(&DataType::Float64)?;
                let out: StringChunked = f.f64()?.iter().map(|v| v.map(|x| js_float_text(x, display))).collect();
                Ok(out.with_name(c.name().clone()).into_column())
            } else {
                Ok(s.cast(&DataType::String)?.into_column())
            }
        },
        |_, f| Ok(Field::new(f.name().clone(), DataType::String)),
    )
}

pub fn text_of(e: Expr, k: K) -> Expr {
    match k {
        K::Date => e.dt().strftime("%Y-%m-%d"),
        K::Dt => dt_text(e),
        K::Text => e,
        K::Num => num_text(e, false),
        _ => e.cast(DataType::String),
    }
}

pub fn display_of(e: Expr, k: K) -> Expr {
    match k {
        K::Bool => when(e.clone().is_null()).then(lit(NULL).cast(DataType::String)).when(e).then(lit("TRUE")).otherwise(lit("FALSE")),
        K::Num => num_text(e, true),
        _ => text_of(e, k),
    }
}

fn num_of(e: Expr, k: K, locale: &str) -> Expr {
    match k {
        K::Text | K::Any => num_from_text(e.cast(DataType::String), locale),
        K::Bool => e.cast(DataType::Float64),
        _ => e,
    }
}

fn date_of(e: Expr, k: K, locale: &str) -> (Expr, K) {
    match k {
        K::Date | K::Dt => (e, k),
        _ => (date_from_text(e.cast(DataType::String), locale), K::Date),
    }
}

pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn parse_iso(s: &str) -> Option<(i64, bool)> {
    let s = s.trim();
    let b = s.as_bytes();
    if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y: i64 = s[0..4].parse().ok()?;
    let m: i64 = s[5..7].parse().ok()?;
    let d: i64 = s[8..10].parse().ok()?;
    let days = days_from_civil(y, m, d);
    if b.len() >= 16 {
        let h: i64 = s[11..13].parse().ok()?;
        let mi: i64 = s[14..16].parse().ok()?;
        let sec: i64 = if b.len() >= 19 { s[17..19].parse().ok()? } else { 0 };
        return Some((days * DAY_MS + (h * 3600 + mi * 60 + sec) * 1000, true));
    }
    Some((days, false))
}

fn date_lit(days: i64) -> Expr {
    lit(days as i32).cast(DataType::Date)
}
fn dt_lit(ms: i64) -> Expr {
    lit(ms).cast(DataType::Datetime(TimeUnit::Milliseconds, None))
}

pub fn lit_of(v: &Value) -> (Expr, K) {
    match v {
        Value::Null => (lit(NULL), K::Null),
        Value::Bool(b) => (lit(*b), K::Bool),
        Value::Number(n) => {
            let f = n.as_f64().unwrap_or(0.0);
            if f.fract() == 0.0 && f.abs() < 9.0e15 {
                (lit(f as i64), K::Num)
            } else {
                (lit(f), K::Num)
            }
        }
        Value::String(s) => (lit(s.as_str()), K::Text),
        Value::Object(o) => {
            let ms = o.get("d").and_then(|x| x.as_f64()).unwrap_or(0.0) as i64;
            if ms % DAY_MS == 0 {
                (date_lit(ms / DAY_MS), K::Date)
            } else {
                (dt_lit(ms), K::Dt)
            }
        }
        _ => (lit(NULL), K::Null),
    }
}

fn s(n: &Value, k: &str) -> String {
    n[k].as_str().unwrap_or("").to_string()
}

fn int_arg(n: &Value, i: usize, what: &str) -> R<i64> {
    let a = &n["args"][i];
    if a["k"] == "lit" {
        if let Some(f) = a["v"].as_f64() {
            return Ok(f as i64);
        }
    }
    Err(format!("{what} needs a fixed number in Polars"))
}

fn signed_int_arg(n: &Value, i: usize, what: &str) -> R<i64> {
    let a = &n["args"][i];
    if a["k"] == "un" && a["op"] == "-" && a["a"]["k"] == "lit" {
        if let Some(f) = a["a"]["v"].as_f64() {
            if f.fract() == 0.0 {
                return Ok(-(f as i64));
            }
        }
    }
    if a["k"] == "lit" && a["v"].as_f64().map(|f| f.fract() != 0.0).unwrap_or(false) {
        return Err(format!("{what} needs a whole number in Polars"));
    }
    int_arg(n, i, what)
}

type Arg = (Expr, K, Option<String>);

fn with_raw(n: &Value, cx: &Cx) -> R<Arg> {
    let (e, k) = compile(n, cx)?;
    let raw = if n["k"] == "lit" { n["v"].as_str().map(String::from) } else { None };
    Ok((e, k, raw))
}

fn list_items(n: &Value, cx: &Cx) -> R<Vec<Arg>> {
    if n["k"] != "list" {
        return Err("Expected a list like {\"A\", \"B\"}".into());
    }
    n["items"].as_array().cloned().unwrap_or_default().iter().map(|x| with_raw(x, cx)).collect()
}

fn in_list(x: Arg, items: Vec<Arg>, cx: &Cx) -> Expr {
    items
        .into_iter()
        .map(|it| compare("=", x.clone(), it, cx))
        .reduce(|a, b| a.or(b))
        .unwrap_or(lit(false))
}

fn compare(op: &str, a: Arg, b: Arg, cx: &Cx) -> Expr {
    let (mut ea, ka, ra) = a;
    let (mut eb, kb, rb) = b;
    if ka == K::Null || kb == K::Null {
        let other = if ka == K::Null { eb } else { ea };
        return match op {
            "=" => other.is_null(),
            "<>" => other.is_not_null(),
            _ => lit(NULL).cast(DataType::Boolean),
        };
    }
    let (an, bn) = (ea.clone().is_null(), eb.clone().is_null());
    let fix_date = |raw: &Option<String>, kd: K| -> Option<Expr> {
        let (v, is_dt) = parse_iso(raw.as_deref()?)?;
        Some(match (kd, is_dt) {
            (K::Date, false) => date_lit(v),
            (K::Date, true) => date_lit(v.div_euclid(DAY_MS)),
            (_, false) => dt_lit(v * DAY_MS),
            (_, true) => dt_lit(v),
        })
    };
    let (mut ka2, mut kb2) = (ka, kb);
    if matches!(ka, K::Date | K::Dt) && kb == K::Text {
        if let Some(x) = fix_date(&rb, ka) {
            eb = x;
            kb2 = ka;
        }
    } else if matches!(kb, K::Date | K::Dt) && ka == K::Text {
        if let Some(x) = fix_date(&ra, kb) {
            ea = x;
            ka2 = kb;
        }
    }
    let eq_op = matches!(op, "=" | "<>");
    if eq_op && ka2 == K::Num && kb2 == K::Text {
        eb = num_from_text(eb, cx.locale);
        kb2 = K::Num;
    } else if eq_op && kb2 == K::Num && ka2 == K::Text {
        ea = num_from_text(ea, cx.locale);
        ka2 = K::Num;
    }
    if ka2 == K::Date && kb2 == K::Dt {
        ea = ea.cast(DataType::Datetime(TimeUnit::Milliseconds, None));
    } else if ka2 == K::Dt && kb2 == K::Date {
        eb = eb.cast(DataType::Datetime(TimeUnit::Milliseconds, None));
    } else if ka2 != kb2 && ka2 != K::Any && kb2 != K::Any {
        ea = text_of(ea, ka2);
        eb = text_of(eb, kb2);
    }
    let same = || {
        when(an.clone().or(bn.clone()))
            .then(an.clone().eq(bn.clone()))
            .otherwise(ea.clone().eq(eb.clone()).fill_null(lit(false)))
    };
    match op {
        "=" => same(),
        "<>" => same().not(),
        "<" => ea.lt(eb),
        ">" => ea.gt(eb),
        "<=" => ea.lt_eq(eb),
        _ => ea.gt_eq(eb),
    }
}

fn bin(n: &Value, cx: &Cx) -> R<(Expr, K)> {
    let op = s(n, "op");
    if op == "in" {
        let x = with_raw(&n["a"], cx)?;
        let items = list_items(&n["b"], cx)?;
        return Ok((in_list(x, items, cx), K::Bool));
    }
    if matches!(op.as_str(), "=" | "<>" | "<" | ">" | "<=" | ">=") {
        return Ok((compare(&op, with_raw(&n["a"], cx)?, with_raw(&n["b"], cx)?, cx), K::Bool));
    }
    let a = compile(&n["a"], cx)?;
    let b = compile(&n["b"], cx)?;
    Ok(match op.as_str() {
        "and" => (a.0.and(b.0), K::Bool),
        "or" => (a.0.or(b.0), K::Bool),
        "&" => {
            let both_null = a.0.clone().is_null().and(b.0.clone().is_null());
            let e = concat_str([text_of(a.0, a.1), text_of(b.0, b.1)], "", true);
            (when(both_null).then(lit(NULL).cast(DataType::String)).otherwise(e), K::Text)
        }
        "+" | "-" if matches!(a.1, K::Date | K::Dt) && b.1 != K::Date && b.1 != K::Dt => {
            let days = num_of(b.0, b.1, cx.locale);
            let sign = if op == "+" { 1.0 } else { -1.0 };
            let ms = a.0.cast(DataType::Datetime(TimeUnit::Milliseconds, None)).cast(DataType::Int64).cast(DataType::Float64)
                + days * lit(sign * DAY_MS as f64);
            let out = ms.cast(DataType::Int64).cast(DataType::Datetime(TimeUnit::Milliseconds, None));
            if a.1 == K::Date {
                (out.cast(DataType::Date), K::Date)
            } else {
                (out, K::Dt)
            }
        }
        "-" if matches!(a.1, K::Date | K::Dt) && matches!(b.1, K::Date | K::Dt) => {
            let to_ms = |e: Expr| e.cast(DataType::Datetime(TimeUnit::Milliseconds, None)).cast(DataType::Int64).cast(DataType::Float64);
            (((to_ms(a.0) - to_ms(b.0)) / lit(DAY_MS as f64) + lit(0.5)).floor().cast(DataType::Int64), K::Num)
        }
        _ => {
            let x = num_of(a.0, a.1, cx.locale);
            let y = num_of(b.0, b.1, cx.locale);
            match op.as_str() {
                "+" => (x + y, K::Num),
                "-" => (x - y, K::Num),
                "*" => (x * y, K::Num),
                "/" => {
                    let yf = y.cast(DataType::Float64);
                    (when(yf.clone().eq(lit(0.0))).then(lit(NULL).cast(DataType::Float64)).otherwise(div(x.cast(DataType::Float64), yf)), K::Num)
                }
                o => return Err(format!("Operator {o} isn't supported by Polars")),
            }
        }
    })
}

fn unify(a: (Expr, K), b: (Expr, K)) -> (Expr, Expr, K) {
    if a.1 == b.1 || b.1 == K::Null {
        return (a.0, b.0, a.1);
    }
    if a.1 == K::Null {
        return (a.0, b.0, b.1);
    }
    if matches!(a.1, K::Num | K::Bool) && matches!(b.1, K::Num | K::Bool) {
        return (a.0.cast(DataType::Float64), b.0.cast(DataType::Float64), K::Num);
    }
    (text_of(a.0, a.1), text_of(b.0, b.1), K::Text)
}

pub fn compile(n: &Value, cx: &Cx) -> R<(Expr, K)> {
    match n["k"].as_str().unwrap_or("") {
        "lit" => Ok(lit_of(&n["v"])),
        "col" => {
            let name = s(n, "name");
            let dt = cx.types.get(&name).ok_or_else(|| format!("Column `{name}` not found"))?;
            Ok((col(name.as_str()), kind_of(dt)))
        }
        "list" => Err("A list can only be used with `in` or List.Contains".into()),
        "un" => {
            let (e, k) = compile(&n["a"], cx)?;
            if s(n, "op") == "not" {
                Ok((e.not(), K::Bool))
            } else {
                Ok((lit(0) - num_of(e, k, cx.locale), K::Num))
            }
        }
        "if" => {
            let (c, _) = compile(&n["c"], cx)?;
            let (a, b, k) = unify(compile(&n["a"], cx)?, compile(&n["b"], cx)?);
            Ok((when(c).then(a).otherwise(b), k))
        }
        "try" => {
            let (a, b, k) = unify(compile(&n["a"], cx)?, compile(&n["b"], cx)?);
            Ok((coalesce(&[a, b]), k))
        }
        "bin" => bin(n, cx),
        "call" => call(n, cx),
        k => Err(format!("Unsupported formula node {k}")),
    }
}

fn to_ms_f(e: Expr) -> Expr {
    e.cast(DataType::Datetime(TimeUnit::Milliseconds, None)).cast(DataType::Int64).cast(DataType::Float64)
}

fn diff_days(from: Expr, to: Expr) -> Expr {
    ((to_ms_f(to) - to_ms_f(from)) / lit(DAY_MS as f64) + lit(0.5)).floor().cast(DataType::Int64)
}

fn to_strftime(f: &str) -> String {
    const TOKENS: [(&str, &str); 8] = [("yyyy", "%Y"), ("MMMM", "%B"), ("MMM", "%b"), ("MM", "%m"), ("dd", "%d"), ("HH", "%H"), ("mm", "%M"), ("ss", "%S")];
    let mut out = String::new();
    let mut rest = f;
    'scan: while let Some(c) = rest.chars().next() {
        for (token, spec) in TOKENS {
            if let Some(tail) = rest.strip_prefix(token) {
                out.push_str(spec);
                rest = tail;
                continue 'scan;
            }
        }
        if c == '%' {
            out.push_str("%%");
        } else {
            out.push(c);
        }
        rest = &rest[c.len_utf8()..];
    }
    out
}

fn call(n: &Value, cx: &Cx) -> R<(Expr, K)> {
    let f = s(n, "fn");
    let raw = n["args"].as_array().cloned().unwrap_or_default();
    let arg = |i: usize| -> R<(Expr, K)> { raw.get(i).map(|x| compile(x, cx)).unwrap_or(Ok((lit(NULL), K::Null))) };
    let t = |i: usize| -> R<Expr> { arg(i).map(|(e, k)| text_of(e, k)) };
    let num = |i: usize| -> R<Expr> { arg(i).map(|(e, k)| num_of(e, k, cx.locale)) };
    let date = |i: usize| -> R<(Expr, K)> { arg(i).map(|(e, k)| date_of(e, k, cx.locale)) };
    let i64e = |e: Expr| e.cast(DataType::Int64);
    Ok(match f.as_str() {
        "Text.Upper" => (t(0)?.str().to_uppercase(), K::Text),
        "Text.Lower" => (t(0)?.str().to_lowercase(), K::Text),
        "Text.Trim" => (trim(t(0)?), K::Text),
        "Text.Length" => (i64e(t(0)?.str().len_chars()), K::Num),
        "Text.Start" => (t(0)?.str().slice(lit(0i64), num(1)?.cast(DataType::UInt64)), K::Text),
        "Text.End" => (t(0)?.str().tail(num(1)?.cast(DataType::Int64)), K::Text),
        "Text.Middle" => {
            let len = if raw.len() > 2 { num(2)?.cast(DataType::UInt64) } else { lit(NULL).cast(DataType::UInt64) };
            (t(0)?.str().slice(num(1)?.cast(DataType::Int64), len), K::Text)
        }
        "Text.Contains" => (t(0)?.str().contains_literal(t(1)?), K::Bool),
        "Text.StartsWith" => (t(0)?.str().starts_with(t(1)?), K::Bool),
        "Text.EndsWith" => (t(0)?.str().ends_with(t(1)?), K::Bool),
        "Text.Replace" => (t(0)?.str().replace_all(t(1)?, t(2)?, true), K::Text),
        "Text.From" => (t(0)?, K::Text),
        "Text.Combine" => {
            let parts: R<Vec<Expr>> = (0..raw.len()).map(t).collect();
            (concat_str(parts?, "", true), K::Text)
        }
        "Text.PadStart" | "Text.PadEnd" => {
            let width = int_arg(n, 1, &f)?.max(0) as usize;
            let fill = if raw.len() > 2 {
                raw[2]["v"].as_str().and_then(|x| x.chars().next()).ok_or_else(|| format!("{f} needs a fixed pad character in Polars"))?
            } else {
                ' '
            };
            let e = t(0)?;
            (if f == "Text.PadStart" { e.str().pad_start(lit(width as u64), fill) } else { e.str().pad_end(lit(width as u64), fill) }, K::Text)
        }
        "Text.RegexMatch" => (t(0)?.str().contains(t(1)?, false), K::Bool),
        "Text.RegexReplace" => (t(0)?.str().replace_all(t(1)?, t(2)?, false), K::Text),
        "Number.Round" => {
            let d = if raw.len() > 1 { int_arg(n, 1, &f)?.max(0) as u32 } else { 0 };
            (num(0)?.cast(DataType::Float64).round(d, RoundMode::HalfToEven), K::Num)
        }
        "Number.RoundUp" => (i64e(num(0)?.cast(DataType::Float64).ceil()), K::Num),
        "Number.RoundDown" => (i64e(num(0)?.cast(DataType::Float64).floor()), K::Num),
        "Number.Abs" => (num(0)?.abs(), K::Num),
        "Number.Clamp" => {
            let (x, lo, hi) = (num(0)?.cast(DataType::Float64), num(1)?.cast(DataType::Float64), num(2)?.cast(DataType::Float64));
            let floored = when(x.clone().lt(lo.clone())).then(lo.clone()).otherwise(x.clone());
            let clamped = when(floored.clone().gt(hi.clone())).then(hi.clone()).otherwise(floored);
            let missing = x.is_null().or(lo.is_null()).or(hi.is_null());
            (when(missing).then(lit(NULL).cast(DataType::Float64)).otherwise(clamped), K::Num)
        }
        "Text.RegexExtract" => {
            let group = if raw.len() > 2 { int_arg(n, 2, &f)?.max(0) as usize } else { 0 };
            (t(0)?.str().extract(t(1)?, group), K::Text)
        }
        "Number.Mod" => {
            let (x, y) = (num(0)?.cast(DataType::Float64), num(1)?.cast(DataType::Float64));
            let m = ((x % y.clone()) + y.clone()) % y.clone();
            (when(y.eq(lit(0.0))).then(lit(NULL).cast(DataType::Float64)).otherwise(m), K::Num)
        }
        "Number.Power" => (num(0)?.cast(DataType::Float64).pow(num(1)?.cast(DataType::Float64)), K::Num),
        "Number.Sqrt" => {
            let x = num(0)?.cast(DataType::Float64);
            (when(x.clone().lt(lit(0.0))).then(lit(NULL).cast(DataType::Float64)).otherwise(x.sqrt()), K::Num)
        }
        "Number.From" => {
            let (e, k) = arg(0)?;
            (if matches!(k, K::Date | K::Dt) { e.cast(DataType::Float64) } else { num_of(e, k, "en-US").cast(DataType::Float64) }, K::Num)
        }
        "Date.Year" => (i64e(date(0)?.0.dt().year()), K::Num),
        "Date.Month" => (i64e(date(0)?.0.dt().month()), K::Num),
        "Date.Day" => (i64e(date(0)?.0.dt().day()), K::Num),
        "Date.Quarter" => (i64e(date(0)?.0.dt().quarter()), K::Num),
        "Date.DayOfWeek" => (i64e(date(0)?.0.dt().weekday()), K::Num),
        "Date.AddDays" => {
            let (d, k) = date(0)?;
            let days = num(1)?;
            let ms = d.cast(DataType::Datetime(TimeUnit::Milliseconds, None)).cast(DataType::Int64).cast(DataType::Float64) + days * lit(DAY_MS as f64);
            let out = ms.cast(DataType::Int64).cast(DataType::Datetime(TimeUnit::Milliseconds, None));
            if k == K::Date { (out.cast(DataType::Date), K::Date) } else { (out, K::Dt) }
        }
        "Text.Clean" => (trim(t(0)?.str().replace_all(lit(r"[\x00-\x1f\x7f]"), lit(""), false).str().replace_all(lit(r"\s+"), lit(" "), false)), K::Text),
        "Text.BeforeDelimiter" => {
            let (x, d) = (t(0)?, t(1)?);
            let first = x.clone().str().splitn(d.clone(), 2).struct_().field_by_name("field_0");
            (when(d.eq(lit(""))).then(x.str().head(lit(0i64))).otherwise(first), K::Text)
        }
        "Text.AfterDelimiter" => {
            let (x, d) = (t(0)?, t(1)?);
            let rest = x.clone().str().splitn(d.clone(), 2).struct_().field_by_name("field_1").fill_null(lit(""));
            let rest = when(x.clone().is_null()).then(lit(NULL).cast(DataType::String)).otherwise(rest);
            (when(d.eq(lit(""))).then(x).otherwise(rest), K::Text)
        }
        "Number.Sign" => {
            let x = num(0)?.cast(DataType::Float64);
            let sg = when(x.clone().gt(lit(0.0))).then(lit(1i64)).when(x.clone().lt(lit(0.0))).then(lit(-1i64)).otherwise(lit(0i64));
            (when(x.is_null()).then(lit(NULL).cast(DataType::Int64)).otherwise(sg), K::Num)
        }
        "Number.IntegerDivide" => {
            let (x, y) = (num(0)?.cast(DataType::Float64), num(1)?.cast(DataType::Float64));
            (when(y.clone().eq(lit(0.0))).then(lit(NULL).cast(DataType::Int64)).otherwise(i64e(div(x, y).floor())), K::Num)
        }
        "Number.Log" => {
            let x = num(0)?.cast(DataType::Float64);
            (when(x.clone().lt_eq(lit(0.0))).then(lit(NULL).cast(DataType::Float64)).otherwise(x.log(lit(std::f64::consts::E))), K::Num)
        }
        "Date.WeekOfYear" => (i64e(date(0)?.0.dt().week()), K::Num),
        "Date.MonthName" => (date(0)?.0.dt().strftime("%B"), K::Text),
        "Date.DayOfWeekName" => (date(0)?.0.dt().strftime("%A"), K::Text),
        "Date.StartOfMonth" => (date(0)?.0.cast(DataType::Date).dt().month_start(), K::Date),
        "Date.EndOfMonth" => (date(0)?.0.cast(DataType::Date).dt().month_end(), K::Date),
        "Date.AddMonths" => {
            let (d, k) = date(0)?;
            let m = signed_int_arg(n, 1, &f)?;
            (d.dt().offset_by(lit(format!("{m}mo"))), k)
        }
        "Text.Repeat" => {
            let times = int_arg(n, 1, &f)?;
            if times > 1000 {
                return Err(format!("{f} with more than 1000 repeats runs on the built-in engine"));
            }
            let x = t(0)?;
            if times <= 0 {
                (x.str().head(lit(0i64)), K::Text)
            } else {
                (concat_str(vec![x; times as usize], "", false), K::Text)
            }
        }
        "Date.ToText" => {
            let fmt = if raw.len() > 1 {
                if raw[1]["k"] != "lit" {
                    return Err(format!("{f} needs a fixed format in Polars"));
                }
                raw[1]["v"].as_str().ok_or_else(|| format!("{f} needs a fixed format in Polars"))?.to_string()
            } else {
                String::new()
            };
            let fmt = if fmt.is_empty() { "yyyy-MM-dd".to_string() } else { fmt };
            (date(0)?.0.cast(DataType::Datetime(TimeUnit::Milliseconds, None)).dt().strftime(&to_strftime(&fmt)), K::Text)
        }
        "Date.DiffDays" => (diff_days(date(0)?.0, date(1)?.0), K::Num),
        "#date" => {
            let (y, m, d) = (int_arg(n, 0, "#date")?, int_arg(n, 1, "#date")?, int_arg(n, 2, "#date")?);
            (date_lit(days_from_civil(y, m, d)), K::Date)
        }
        "Coalesce" => {
            let items: R<Vec<(Expr, K)>> = (0..raw.len()).map(arg).collect();
            let items = items?;
            let k = items.iter().map(|x| x.1).find(|k| *k != K::Null).unwrap_or(K::Null);
            let mixed = items.iter().any(|x| x.1 != k && x.1 != K::Null);
            let exprs: Vec<Expr> = items.into_iter().map(|(e, kk)| if mixed { text_of(e, kk) } else { e }).collect();
            (coalesce(&exprs), if mixed { K::Text } else { k })
        }
        "Value.IsNull" => (arg(0)?.0.is_null(), K::Bool),
        "List.Contains" => {
            let items = list_items(&raw[0], cx)?;
            (in_list(with_raw(&raw[1], cx)?, items, cx), K::Bool)
        }
        other => return Err(format!("Formula function {other} isn't supported by Polars yet")),
    })
}

pub fn schema_map(schema: &Schema) -> HashMap<String, DataType> {
    schema.iter().map(|(n, d)| (n.to_string(), d.clone())).collect()
}

type ErrExpr = Option<Expr>;

fn or_err(a: ErrExpr, b: ErrExpr) -> ErrExpr {
    match (a, b) {
        (None, x) | (x, None) => x,
        (Some(x), Some(y)) => Some(x.or(y)),
    }
}

fn pick_err(cond: Expr, then: ErrExpr, otherwise: ErrExpr) -> ErrExpr {
    if then.is_none() && otherwise.is_none() {
        return None;
    }
    Some(when(cond).then(then.unwrap_or(lit(false))).otherwise(otherwise.unwrap_or(lit(false))))
}

fn stop_on_null(is_null: Expr, err: ErrExpr, rest: ErrExpr) -> ErrExpr {
    if err.is_none() && rest.is_none() {
        return None;
    }
    let rest = rest.unwrap_or(lit(false));
    Some(match err {
        Some(e) => when(e).then(lit(true)).when(is_null).then(lit(false)).otherwise(rest),
        None => when(is_null).then(lit(false)).otherwise(rest),
    })
}

fn errs(n: &Value, cx: &Cx, flagged: &dyn Fn(&str) -> bool) -> R<ErrExpr> {
    let sub = |k: &str| errs(&n[k], cx, flagged);
    Ok(match n["k"].as_str().unwrap_or("") {
        "col" => {
            let name = s(n, "name");
            if flagged(&name) {
                Some(col(format!("{}{}", crate::ERR_PREFIX, name).as_str()).fill_null(lit(false)))
            } else {
                None
            }
        }
        "un" => sub("a")?,
        "if" => {
            let (c, _) = compile(&n["c"], cx)?;
            or_err(sub("c")?, pick_err(c.fill_null(lit(false)), sub("a")?, sub("b")?))
        }
        "try" => match sub("a")? {
            None => None,
            Some(a) => Some(when(a).then(sub("b")?.unwrap_or(lit(false))).otherwise(lit(false))),
        },
        "bin" => {
            let op = s(n, "op");
            let (ea, eb) = (sub("a")?, sub("b")?);
            match op.as_str() {
                "and" | "or" => {
                    let (x, _) = compile(&n["a"], cx)?;
                    let skip = if op == "and" { x.eq_missing(lit(false)) } else { x.eq_missing(lit(true)) };
                    or_err(ea, eb.map(|y| skip.not().and(y)))
                }
                "in" => ea,
                "/" => {
                    let (x, kx) = compile(&n["a"], cx)?;
                    let (y, ky) = compile(&n["b"], cx)?;
                    let zero = x.is_not_null().and(y.clone().is_not_null()).and(num_of(y, ky, cx.locale).cast(DataType::Float64).eq(lit(0.0)));
                    let _ = kx;
                    or_err(or_err(ea, eb), Some(zero))
                }
                _ => or_err(ea, eb),
            }
        }
        "call" => {
            let f = s(n, "fn");
            let raw = n["args"].as_array().cloned().unwrap_or_default();
            match f.as_str() {
                "Coalesce" | "Value.IsNull" | "Value.IsError" => None,
                "Text.Combine" => {
                    let mut acc: ErrExpr = None;
                    for a in &raw {
                        acc = or_err(acc, errs(a, cx, flagged)?);
                    }
                    acc
                }
                "List.Contains" => match raw.get(1) {
                    Some(x) => errs(x, cx, flagged)?,
                    None => None,
                },
                _ => {
                    let mut compiled: Vec<(Expr, K)> = Vec::new();
                    let mut arg_errs: Vec<ErrExpr> = Vec::new();
                    for a in &raw {
                        compiled.push(compile(a, cx)?);
                        arg_errs.push(errs(a, cx, flagged)?);
                    }
                    let num = |i: usize| compiled.get(i).map(|(e, k)| num_of(e.clone(), *k, cx.locale).cast(DataType::Float64));
                    let mut domain: ErrExpr = match f.as_str() {
                        "Number.Sqrt" => num(0).map(|x| x.lt(lit(0.0))),
                        "Number.Log" => num(0).map(|x| x.lt_eq(lit(0.0))),
                        "Number.Mod" | "Number.IntegerDivide" => num(1).map(|y| y.eq(lit(0.0))),
                        "Number.From" => compiled.first().filter(|(_, k)| matches!(k, K::Text | K::Any)).map(|(e, _)| num_from_text(e.clone().cast(DataType::String), "en-US").is_null()),
                        "Date.From" => compiled.first().filter(|(_, k)| matches!(k, K::Text | K::Any)).map(|(e, _)| date_from_text(e.clone().cast(DataType::String), "en-US").is_null()),
                        _ => None,
                    };
                    let (value, kind) = compile(n, cx)?;
                    if kind == K::Num {
                        let v = value.cast(DataType::Float64);
                        domain = or_err(domain, Some(v.clone().is_infinite().or(v.is_nan())));
                    }
                    let mut acc = domain;
                    for i in (0..compiled.len()).rev() {
                        acc = stop_on_null(compiled[i].0.clone().is_null(), arg_errs[i].clone(), acc);
                    }
                    acc
                }
            }
        }
        _ => None,
    })
}

pub fn eval_errors(expr: &Value, schema: &Schema, locale: &str) -> R<Option<Expr>> {
    let types = schema_map(schema);
    let cx = Cx { types: &types, locale };
    let flagged = |name: &str| schema.get(format!("{}{}", crate::ERR_PREFIX, name).as_str()).is_some();
    errs(expr, &cx, &flagged)
}

pub fn eval(expr: &Value, schema: &Schema, locale: &str) -> R<(Expr, K)> {
    let types = schema_map(schema);
    let cx = Cx { types: &types, locale };
    compile(expr, &cx)
}

#[cfg(test)]
mod conversion_tests {
    use super::*;

    fn same_float(a: Option<f64>, b: Option<f64>) -> bool {
        match (a, b) {
            (None, None) => true,
            (Some(x), Some(y)) => (x == y) || (x.is_nan() && y.is_nan()) || (x != y && (x - y).abs() <= 4.5e-16 * x.abs().max(y.abs())),
            _ => false,
        }
    }

    fn dates_fixture() -> Option<serde_json::Value> {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/dates.json");
        let Ok(text) = std::fs::read_to_string(&path) else {
            eprintln!("tests/fixtures/dates.json missing — run `node scripts/gen-fixtures.mjs` from the repo root");
            return None;
        };
        Some(serde_json::from_str(&text).unwrap())
    }

    #[test]
    fn text_to_number_matches_the_built_in_engine() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/numbers.json");
        let Ok(text) = std::fs::read_to_string(&path) else {
            eprintln!("tests/fixtures/numbers.json missing — run `node scripts/gen-fixtures.mjs` from the repo root");
            return;
        };
        let fx: serde_json::Value = serde_json::from_str(&text).unwrap();
        let corpus: Vec<Option<String>> = fx["corpus"].as_array().unwrap().iter().map(|v| v.as_str().map(String::from)).collect();
        for locale in ["en-US", "de-DE", "en-GB", "fr-FR"] {
            let df = DataFrame::new_infer_height(vec![Series::new("s".into(), corpus.clone()).into()]).unwrap();
            let out = df.lazy().select([num_from_text(col("s"), locale).alias("n")]).collect().unwrap();
            let got: Vec<Option<f64>> = out.column("n").unwrap().f64().unwrap().iter().map(|v| v.filter(|x| x.is_finite())).collect();
            let want: Vec<Option<f64>> = fx["number"][locale].as_array().unwrap().iter().map(|v| v.as_f64()).collect();
            let want_int: Vec<Option<f64>> = fx["int"][locale].as_array().unwrap().iter().map(|v| v.as_f64()).collect();
            let mut bad: Vec<String> = Vec::new();
            for i in 0..corpus.len() {
                if !same_float(got[i], want[i]) {
                    bad.push(format!("number {:?} -> got {:?}, built-in {:?}", corpus[i], got[i], want[i]));
                }
                let rounded = got[i].filter(|x| x.abs() < 9e15).map(|x| (x + 0.5).floor());
                if want_int[i].map(|x| x.abs() < 9e15).unwrap_or(true) && !same_float(rounded, want_int[i].filter(|x| x.abs() < 9e15)) {
                    bad.push(format!("int {:?} -> got {:?}, built-in {:?}", corpus[i], rounded, want_int[i]));
                }
            }
            assert!(bad.is_empty(), "{locale}: {} of {} strings differ\n{}", bad.len(), corpus.len(), bad.iter().take(25).cloned().collect::<Vec<_>>().join("\n"));
        }
    }

    #[test]
    fn text_to_bool_matches_the_built_in_engine() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/numbers.json");
        let Ok(text) = std::fs::read_to_string(&path) else {
            eprintln!("tests/fixtures/numbers.json missing — run `node scripts/gen-fixtures.mjs` from the repo root");
            return;
        };
        let fx: serde_json::Value = serde_json::from_str(&text).unwrap();
        let corpus: Vec<Option<String>> = fx["bools"].as_array().unwrap().iter().map(|v| v.as_str().map(String::from)).collect();
        let df = DataFrame::new_infer_height(vec![Series::new("s".into(), corpus.clone()).into()]).unwrap();
        let out = df.lazy().select([bool_from_text(col("s")).alias("b")]).collect().unwrap();
        let got: Vec<Option<bool>> = out.column("b").unwrap().bool().unwrap().iter().collect();
        let want: Vec<Option<bool>> = fx["bool"].as_array().unwrap().iter().map(|v| v.as_bool()).collect();
        let bad: Vec<String> = (0..corpus.len()).filter(|&i| got[i] != want[i]).map(|i| format!("{:?} -> got {:?}, built-in {:?}", corpus[i], got[i], want[i])).collect();
        assert!(bad.is_empty(), "{} of {} strings differ\n{}", bad.len(), corpus.len(), bad.iter().take(25).cloned().collect::<Vec<_>>().join("\n"));
    }

    #[test]
    fn text_to_date_and_datetime_matches_the_built_in_engine() {
        let Some(fx) = dates_fixture() else { return };
        let corpus: Vec<Option<String>> = fx["corpus"].as_array().unwrap().iter().map(|v| v.as_str().map(String::from)).collect();
        assert!(corpus.len() > 2000);
        for locale in ["en-US", "de-DE", "en-GB", "fr-FR"] {
            let df = DataFrame::new_infer_height(vec![Series::new("s".into(), corpus.clone()).into()]).unwrap();
            let out = df.lazy().select([date_from_text(col("s"), locale).alias("d"), dt_from_text(col("s"), locale).alias("t")]).collect().unwrap();
            let days: Vec<Option<i32>> = out.column("d").unwrap().date().unwrap().phys.iter().collect();
            let stamps: Vec<Option<i64>> = out.column("t").unwrap().datetime().unwrap().phys.iter().collect();
            let want_days: Vec<Option<i64>> = fx["date"][locale].as_array().unwrap().iter().map(|v| v.as_i64()).collect();
            let want_stamps: Vec<Option<i64>> = fx["datetime"][locale].as_array().unwrap().iter().map(|v| v.as_i64()).collect();
            let bad_days: Vec<String> = (0..corpus.len()).filter(|&i| days[i].map(i64::from) != want_days[i]).take(12).map(|i| format!("{:?} -> got {:?}, built-in {:?}", corpus[i], days[i], want_days[i])).collect();
            let bad_stamps: Vec<String> = (0..corpus.len()).filter(|&i| stamps[i] != want_stamps[i]).take(12).map(|i| format!("{:?} -> got {:?}, built-in {:?}", corpus[i], stamps[i], want_stamps[i])).collect();
            assert!(bad_days.is_empty(), "{locale} date: {} strings\n{}", corpus.len(), bad_days.join("\n"));
            assert!(bad_stamps.is_empty(), "{locale} datetime: {} strings\n{}", corpus.len(), bad_stamps.join("\n"));
        }
    }
}
