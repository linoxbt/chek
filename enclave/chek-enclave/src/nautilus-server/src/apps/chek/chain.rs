// Copyright (c) 2026 Chek contributors
// SPDX-License-Identifier: Apache-2.0

//! On-chain entries (platform `sui`) read through Sui GraphQL: the campaign's entry list and, in a Judged
//! Draw, each entrant's written answer. Nothing here comes from the runner: the enclave reads the campaign
//! object at its own address, so the entrant list it judges is the one the contract recorded.

use super::{http_client, send_with_retry, UpstreamError, SUI_GRAPHQL};
use fastcrypto::encoding::{Base64, Encoding};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::time::Duration;

/// What the enclave needs from a campaign with on-chain entries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OnchainCampaign {
    /// Move type, e.g. `0x…::campaign::Campaign<0x2::sui::SUI>`.
    pub type_repr: String,
    pub source: u8,
    pub mode: u8,
    pub opened_at: u64,
    pub closes_at: u64,
    /// Time of the checkpoint the object was read at.
    pub checkpoint_ms: u64,
    /// Entrant wallets, in entry order.
    pub entries: Vec<[u8; 32]>,
    /// Entry index → answer bytes (Judged Draw only).
    pub answers: HashMap<u32, Vec<u8>>,
}

pub trait EntrySource: Send + Sync {
    fn campaign(
        &self,
        campaign_id: &str,
    ) -> impl Future<Output = Result<OnchainCampaign, UpstreamError>> + Send;
}

pub const CAMPAIGN_QUERY: &str = "query($a: SuiAddress!) { checkpoint { timestamp } object(address: $a) { asMoveObject { contents { type { repr } json } } } }";
pub const ANSWERS_QUERY: &str = "query($t: SuiAddress!, $after: String) { object(address: $t) { dynamicFields(first: 50, after: $after) { nodes { name { bcs } value { ... on MoveValue { bcs } } } pageInfo { hasNextPage endCursor } } } }";

fn errors(v: &Value) -> Result<(), String> {
    match v.get("errors").and_then(Value::as_array) {
        Some(e) if !e.is_empty() => Err(format!("GraphQL error {}", Value::Array(e.clone()))),
        _ => Ok(()),
    }
}

fn parse_address(s: &str) -> Option<[u8; 32]> {
    super::suins::parse_address(s)
}

fn as_u64(v: &Value) -> Option<u64> {
    match v {
        Value::String(s) => s.parse().ok(),
        Value::Number(n) => n.as_u64(),
        _ => None,
    }
}

/// `2026-12-11T21:13:49.803Z` → Unix ms. Only the UTC form GraphQL returns is accepted.
pub fn parse_timestamp_ms(s: &str) -> Option<u64> {
    let s = s.strip_suffix('Z')?;
    let (date, time) = s.split_once('T')?;
    let mut d = date.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut t = hms.split(':').map(|p| p.parse::<i64>().ok());
    let (hh, mm, ss) = (t.next()??, t.next()??, t.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&day) || hh > 23 || mm > 59 || ss > 60 {
        return None;
    }
    let ms: i64 = format!("{:0<3}", &frac[..frac.len().min(3)]).parse().ok()?;
    // Days from civil (Howard Hinnant).
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(((days * 24 + hh) * 60 + mm) * 60 * 1000 + ss * 1000 + ms).ok()
}

/// The first query's response → the campaign (answers empty) and the answers table ID.
pub fn parse_campaign(v: &Value) -> Result<(OnchainCampaign, String), String> {
    errors(v)?;
    let data = v.get("data").ok_or("no data")?;
    let checkpoint_ms = data["checkpoint"]["timestamp"]
        .as_str()
        .and_then(parse_timestamp_ms)
        .ok_or("no checkpoint time")?;
    let contents = &data["object"]["asMoveObject"]["contents"];
    if contents.is_null() {
        return Err("campaign object not found".into());
    }
    let type_repr = contents["type"]["repr"]
        .as_str()
        .ok_or("no object type")?
        .to_owned();
    let j = &contents["json"];
    let small = |k: &str| {
        as_u64(&j[k])
            .and_then(|n| u8::try_from(n).ok())
            .ok_or_else(|| format!("bad {k}"))
    };
    let big = |k: &str| as_u64(&j[k]).ok_or_else(|| format!("bad {k}"));
    // On-chain entry state sits in the nested `onchain` struct (Campaign stays under Sui's 32-field limit).
    let entries = j["onchain"]["entry_list"]
        .as_array()
        .ok_or("no entry_list")?
        .iter()
        .map(|a| a.as_str().and_then(parse_address))
        .collect::<Option<Vec<_>>>()
        .ok_or("bad entry address")?;
    let table = j["onchain"]["answers"]["id"]
        .as_str()
        .ok_or("no answers table")?
        .to_owned();
    Ok((
        OnchainCampaign {
            type_repr,
            source: small("source")?,
            mode: small("mode")?,
            opened_at: big("opened_at")?,
            closes_at: big("closes_at")?,
            checkpoint_ms,
            entries,
            answers: HashMap::new(),
        },
        table,
    ))
}

/// BCS `vector<u8>`: ULEB128 length, then the bytes.
fn bcs_bytes(b: &[u8]) -> Option<Vec<u8>> {
    let (mut len, mut shift, mut i) = (0usize, 0u32, 0usize);
    loop {
        let byte = *b.get(i)?;
        i += 1;
        len |= usize::from(byte & 0x7f).checked_shl(shift)?;
        if byte & 0x80 == 0 {
            break;
        }
        shift += 7;
        if shift > 28 {
            return None;
        }
    }
    (b.len() == i + len).then(|| b[i..].to_vec())
}

/// One page of the answers table → (index, answer) pairs and the next cursor.
#[allow(clippy::type_complexity)]
pub fn parse_answers(v: &Value) -> Result<(Vec<(u32, Vec<u8>)>, Option<String>), String> {
    errors(v)?;
    let df = &v["data"]["object"]["dynamicFields"];
    let nodes = df["nodes"].as_array().ok_or("no answers page")?;
    let mut out = Vec::with_capacity(nodes.len());
    for n in nodes {
        let name = n["name"]["bcs"]
            .as_str()
            .and_then(|s| Base64::decode(s).ok())
            .and_then(|b| <[u8; 4]>::try_from(b.as_slice()).ok())
            .map(u32::from_le_bytes)
            .ok_or("bad answer key")?;
        let value = n["value"]["bcs"]
            .as_str()
            .and_then(|s| Base64::decode(s).ok())
            .and_then(|b| bcs_bytes(&b))
            .ok_or("bad answer value")?;
        out.push((name, value));
    }
    let next = if df["pageInfo"]["hasNextPage"].as_bool() == Some(true) {
        Some(
            df["pageInfo"]["endCursor"]
                .as_str()
                .ok_or("no cursor")?
                .to_owned(),
        )
    } else {
        None
    };
    Ok((out, next))
}

pub struct SuiGraphqlEntries {
    http: reqwest::Client,
}

impl Default for SuiGraphqlEntries {
    fn default() -> Self {
        Self {
            http: http_client(Duration::from_secs(20)),
        }
    }
}

impl SuiGraphqlEntries {
    async fn query(&self, what: &str, body: Value) -> Result<Value, UpstreamError> {
        let resp = send_with_retry(what, || self.http.post(SUI_GRAPHQL).json(&body)).await?;
        resp.json()
            .await
            .map_err(|e| UpstreamError(format!("{what}: {e}")))
    }
}

/// Answers can't exceed the judged cap by much: entries are capped at 5,000 (50 per page).
const MAX_PAGES: usize = 120;

impl EntrySource for SuiGraphqlEntries {
    async fn campaign(&self, campaign_id: &str) -> Result<OnchainCampaign, UpstreamError> {
        let v = self
            .query(
                "campaign read",
                json!({ "query": CAMPAIGN_QUERY, "variables": { "a": campaign_id } }),
            )
            .await?;
        let (mut c, table) =
            parse_campaign(&v).map_err(|e| UpstreamError(format!("campaign read: {e}")))?;
        if c.mode == 1 {
            let mut after: Option<String> = None;
            for _ in 0..MAX_PAGES {
                let v = self
                    .query(
                        "answers read",
                        json!({ "query": ANSWERS_QUERY, "variables": { "t": table, "after": after } }),
                    )
                    .await?;
                let (page, next) =
                    parse_answers(&v).map_err(|e| UpstreamError(format!("answers read: {e}")))?;
                c.answers.extend(page);
                match next {
                    Some(n) => after = Some(n),
                    None => return Ok(c),
                }
            }
            return Err(UpstreamError("answers read: too many pages".into()));
        }
        Ok(c)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamps() {
        assert_eq!(parse_timestamp_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(
            parse_timestamp_ms("2026-12-11T21:13:49.803Z"),
            Some(1_797_023_629_803)
        );
        assert_eq!(
            parse_timestamp_ms("2000-02-29T00:00:00.5Z"),
            Some(951_782_400_500)
        );
        assert_eq!(parse_timestamp_ms("2026-12-11 21:13:49Z"), None);
        assert_eq!(parse_timestamp_ms("2026-13-11T21:13:49Z"), None);
        assert_eq!(parse_timestamp_ms("2026-12-11T21:13:49"), None);
    }

    #[test]
    fn campaign_response() {
        let a = format!("0x{}", "ab".repeat(32));
        let v = json!({"data":{"checkpoint":{"timestamp":"2026-12-11T21:13:49.803Z"},"object":{"asMoveObject":{"contents":{
            "type":{"repr":"0x88::campaign::Campaign<0x2::sui::SUI>"},
            "json":{"source":1,"mode":1,"opened_at":"1000","closes_at":"2000","onchain":{"entry_list":[a, "0x2"],"answers":{"id":"0x77","size":"2"}}}}}}}});
        let (c, table) = parse_campaign(&v).unwrap();
        assert_eq!(table, "0x77");
        assert_eq!(
            (c.source, c.mode, c.opened_at, c.closes_at),
            (1, 1, 1000, 2000)
        );
        assert_eq!(c.entries.len(), 2);
        assert_eq!(c.entries[0], [0xab; 32]);
        assert_eq!(c.entries[1][31], 2);
        assert_eq!(c.checkpoint_ms, 1_797_023_629_803);
        assert!(parse_campaign(
            &json!({"data":{"checkpoint":{"timestamp":"2026-12-11T21:13:49Z"},"object":null}})
        )
        .is_err());
        assert!(parse_campaign(&json!({"errors":[{"message":"boom"}]})).is_err());
    }

    #[test]
    fn answers_page() {
        // key 3u32, value b"hi" → BCS [2, 'h', 'i'].
        let v = json!({"data":{"object":{"dynamicFields":{"nodes":[
            {"name":{"bcs": Base64::encode(3u32.to_le_bytes())},"value":{"bcs": Base64::encode([2u8, b'h', b'i'])}}
        ],"pageInfo":{"hasNextPage":true,"endCursor":"c1"}}}}});
        let (page, next) = parse_answers(&v).unwrap();
        assert_eq!(page, vec![(3, b"hi".to_vec())]);
        assert_eq!(next.as_deref(), Some("c1"));
        let bad = json!({"data":{"object":{"dynamicFields":{"nodes":[
            {"name":{"bcs": Base64::encode(3u32.to_le_bytes())},"value":{"bcs": Base64::encode([5u8, b'h'])}}
        ],"pageInfo":{"hasNextPage":false}}}}});
        assert!(parse_answers(&bad).is_err());
        // A 200-byte answer needs a two-byte length.
        let long = vec![b'x'; 200];
        let mut enc = vec![0xc8, 0x01];
        enc.extend(&long);
        assert_eq!(bcs_bytes(&enc), Some(long));
    }
}
