// Copyright (c) 2026 Chek contributors
// SPDX-License-Identifier: Apache-2.0

//! SuiNS name → address through Sui GraphQL (`address(name:)`). Public full nodes switched off JSON-RPC
//! (`suix_resolveNameServiceAddress`) in late 2026, which closed risk A4 the hard way.

use super::{http_client, send_with_retry, UpstreamError, SUI_GRAPHQL};
use serde_json::{json, Value};
use std::future::Future;
use std::time::Duration;

pub trait NameService: Send + Sync {
    /// The address `name` points to, or None if it has none. Err only if the node can't answer.
    fn resolve(
        &self,
        name: &str,
    ) -> impl Future<Output = Result<Option<[u8; 32]>, UpstreamError>> + Send;
}

/// `0x`-prefixed hex of up to 32 bytes, left-padded (Sui accepts short addresses).
pub fn parse_address(s: &str) -> Option<[u8; 32]> {
    let h = s.strip_prefix("0x")?;
    if h.is_empty() || h.len() > 64 || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mut out = [0u8; 32];
    hex::decode_to_slice(format!("{h:0>64}"), &mut out).ok()?;
    Some(out)
}

pub const QUERY: &str = "query($n: String!) { address(name: $n) { address } }";

pub fn request_body(name: &str) -> Value {
    json!({ "query": QUERY, "variables": { "n": name } })
}

/// `{"data":{"address":{"address":"0x…"}}}` → Some; `{"data":{"address":null}}` → None (unregistered or
/// expired). A GraphQL error that the name itself is malformed is also None: it is the entrant's input, and
/// the name can never resolve. Any other error means the service could not answer.
pub fn parse_response(v: &Value) -> Result<Option<[u8; 32]>, String> {
    if let Some(errors) = v.get("errors").and_then(Value::as_array) {
        if !errors.is_empty() {
            let bad_name = errors.iter().all(|e| {
                e.get("message")
                    .and_then(Value::as_str)
                    .is_some_and(|m| m.contains("Name Service"))
            });
            return if bad_name {
                Ok(None)
            } else {
                Err(format!("GraphQL error {}", Value::Array(errors.clone())))
            };
        }
    }
    let data = v.get("data").ok_or("GraphQL response has no data")?;
    match data.get("address") {
        None => Err("GraphQL response has no address field".into()),
        Some(Value::Null) => Ok(None),
        Some(obj) => match obj.get("address") {
            Some(Value::String(s)) => parse_address(s)
                .map(Some)
                .ok_or_else(|| format!("bad address {s}")),
            other => Err(format!("unexpected address {other:?}")),
        },
    }
}

pub struct SuiGraphqlNames {
    http: reqwest::Client,
}

impl Default for SuiGraphqlNames {
    fn default() -> Self {
        Self {
            http: http_client(Duration::from_secs(15)),
        }
    }
}

impl NameService for SuiGraphqlNames {
    async fn resolve(&self, name: &str) -> Result<Option<[u8; 32]>, UpstreamError> {
        let resp = send_with_retry("SuiNS lookup", || {
            self.http.post(SUI_GRAPHQL).json(&request_body(name))
        })
        .await?;
        let v: Value = resp
            .json()
            .await
            .map_err(|e| UpstreamError(format!("SuiNS lookup: {e}")))?;
        parse_response(&v).map_err(|e| UpstreamError(format!("SuiNS lookup: {e}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Shapes recorded from graphql.testnet.sui.io on 8 Dec 2026.
    #[test]
    fn responses() {
        let ok = json!({"data":{"address":{"address":"0xe64ddfcca209812d891dddf3c275d24adcc654b37ba6681596cb7e81e18e76dc"}}});
        let a = parse_response(&ok).unwrap().unwrap();
        assert_eq!(a[0], 0xe6);
        assert_eq!(a[31], 0xdc);
        assert_eq!(
            parse_response(&json!({"data":{"address":null}})).unwrap(),
            None
        );
        let bad_name = json!({"data":null,"errors":[{"message":"Failed to parse \"String\": Name Service: Only lowercase letters, numbers, and hyphens are allowed"}]});
        assert_eq!(parse_response(&bad_name).unwrap(), None);
        assert!(
            parse_response(&json!({"data":null,"errors":[{"message":"Request timed out"}]}))
                .is_err()
        );
        assert!(parse_response(&json!({"data":{"address":{"address":"nope"}}})).is_err());
        assert!(parse_response(&json!({"data":{}})).is_err());
        assert!(parse_response(&json!({})).is_err());
        let body = request_body("yeti.sui");
        assert_eq!(body["variables"]["n"], "yeti.sui");
        assert!(body["query"]
            .as_str()
            .unwrap()
            .contains("address(name: $n)"));
    }
}
