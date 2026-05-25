//! 마스킹 / 언마스킹 — 탐지된 PII를 토큰으로 치환하고, 역치환을 위한 매핑 반환.
//!
//! Gateway 동작 흐름:
//! 1) 클라이언트가 보낸 텍스트 → `mask()` → 마스킹된 텍스트 + 매핑
//! 2) 매핑은 Cloudflare KV에 암호화 저장 (TTL 1h)
//! 3) LLM 응답 받음 → 매핑으로 `unmask()` → 클라이언트에 원본 복원본 전달

use crate::detector::Detector;
use crate::types::{EntityType, PiiMatch};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 마스킹 결과
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MaskResult {
    /// 마스킹이 적용된 텍스트
    pub text: String,
    /// 토큰 → 원본 매핑 (언마스킹용)
    pub mapping: HashMap<String, String>,
    /// 탐지된 PII 메타데이터 (감사 로그용 — 원본 X)
    pub audit_entries: Vec<AuditEntry>,
}

/// 감사 로그 한 줄 — 원본 PII는 절대 포함 X
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEntry {
    pub entity_type: String,
    pub token: String,
    pub start: usize,
    pub end: usize,
    pub confidence: f32,
}

/// 텍스트의 모든 PII를 토큰으로 치환.
///
/// 토큰 형식: `${ENTITY_TYPE_NNN}` (예: `${RRN_001}`, `${EMAIL_002}`)
/// - 같은 원본 PII는 같은 토큰을 받음 (텍스트 내 중복 제거)
pub fn mask(text: &str) -> MaskResult {
    mask_with_detector(text, &Detector::new())
}

pub fn mask_with_detector(text: &str, detector: &Detector) -> MaskResult {
    let matches = detector.detect(text);

    // 원본 PII → 토큰 매핑 (중복 제거용)
    let mut value_to_token: HashMap<(EntityType, String), String> = HashMap::new();
    let mut mapping: HashMap<String, String> = HashMap::new();
    let mut counters: HashMap<EntityType, usize> = HashMap::new();
    let mut audit: Vec<AuditEntry> = Vec::with_capacity(matches.len());

    // 끝에서부터 치환 — 인덱스 안 깨지게
    let mut out = text.to_string();
    let mut matches_rev: Vec<&PiiMatch> = matches.iter().collect();
    matches_rev.sort_by(|a, b| b.start.cmp(&a.start));

    for m in &matches_rev {
        let key = (m.entity_type, m.matched_text.clone());
        let token = value_to_token.entry(key).or_insert_with(|| {
            let n = counters.entry(m.entity_type).or_insert(0);
            *n += 1;
            let token = format!("${{{}_{:03}}}", m.entity_type.as_str(), n);
            mapping.insert(token.clone(), m.matched_text.clone());
            token
        });
        out.replace_range(m.start..m.end, token);
    }

    for m in &matches {
        // audit는 정방향 순서로 기록
        let key = (m.entity_type, m.matched_text.clone());
        if let Some(token) = value_to_token.get(&key) {
            audit.push(AuditEntry {
                entity_type: m.entity_type.as_str().to_string(),
                token: token.clone(),
                start: m.start,
                end: m.end,
                confidence: m.score(),
            });
        }
    }

    MaskResult {
        text: out,
        mapping,
        audit_entries: audit,
    }
}

/// 마스킹된 텍스트의 토큰을 원본으로 복원.
///
/// LLM 응답에서 토큰이 그대로 살아 돌아왔을 때 (잘 학습된 LLM이면 보존함) 원본 복원.
pub fn unmask(text: &str, mapping: &HashMap<String, String>) -> String {
    let mut out = text.to_string();
    // 긴 토큰부터 치환 (부분 매치 방지 — `${RRN_1}` 이 `${RRN_10}` 안에 있을 수 있음)
    let mut tokens: Vec<&String> = mapping.keys().collect();
    tokens.sort_by_key(|t| std::cmp::Reverse(t.len()));
    for token in tokens {
        if let Some(original) = mapping.get(token) {
            out = out.replace(token, original);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_mask_roundtrip_email() {
        let text = "문의: hong@example.com 으로 연락주세요";
        let result = mask(text);
        assert!(result.text.contains("${EMAIL_001}"));
        assert!(!result.text.contains("hong@example.com"));
        let restored = unmask(&result.text, &result.mapping);
        assert_eq!(restored, text);
    }

    #[test]
    fn test_mask_dedup() {
        // 같은 PII가 두 번 등장하면 같은 토큰을 받아야 함
        let text = "전화 010-1234-5678 또는 010-1234-5678 로";
        let result = mask(text);
        let occurrences = result.text.matches("${PHONE_MOBILE_001}").count();
        assert_eq!(occurrences, 2);
        // 매핑은 1개만
        assert_eq!(result.mapping.len(), 1);
    }

    #[test]
    fn test_mask_multiple_types() {
        let text = "이름 홍길동, 이메일 hong@test.com, 전화 010-1234-5678";
        let result = mask(text);
        assert!(result.text.contains("${EMAIL_001}"));
        assert!(result.text.contains("${PHONE_MOBILE_001}"));
        let restored = unmask(&result.text, &result.mapping);
        assert_eq!(restored, text);
    }

    #[test]
    fn test_audit_no_original_pii() {
        // 감사 로그에는 원본 PII 값이 절대 없어야 함
        let text = "주민번호 800101-1234567 입니다";
        let result = mask(text);
        for entry in &result.audit_entries {
            assert!(
                !serde_json::to_string(entry).unwrap().contains("1234567"),
                "감사 로그에 원본 PII 누출!"
            );
        }
    }
}
