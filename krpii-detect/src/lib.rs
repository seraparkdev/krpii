//! # krpii-detect
//!
//! 한국 PII 탐지/마스킹 라이브러리.
//! Cloudflare Workers (WASM) 또는 일반 Rust 서버에서 사용 가능.
//!
//! ## 사용 예
//!
//! ```
//! use krpii_detect::{Detector, mask, unmask};
//!
//! let text = "연락처: 010-1234-5678 hong@example.com";
//! let result = mask(text);
//! println!("마스킹: {}", result.text);
//! let restored = unmask(&result.text, &result.mapping);
//! assert_eq!(restored, text);
//! ```

pub mod checksum;
pub mod detector;
pub mod mask;
pub mod patterns;
pub mod types;

pub use detector::Detector;
pub use mask::{mask, mask_with_detector, unmask, AuditEntry, MaskResult};
pub use types::{Confidence, DetectOptions, EntityType, PiiMatch};

// ─────────────────────────────────────────────────────────────
// WASM 바인딩 (feature = "wasm")
// ─────────────────────────────────────────────────────────────

#[cfg(feature = "wasm")]
mod wasm_api {
    use super::*;
    use wasm_bindgen::prelude::*;

    /// 텍스트의 PII를 마스킹하고 JSON 결과를 반환.
    ///
    /// 반환 JSON 구조:
    /// ```json
    /// {
    ///   "text": "마스킹된 텍스트",
    ///   "mapping": { "${RRN_001}": "800101-1234567", ... },
    ///   "audit_entries": [ { "entity_type": "RRN", ... } ]
    /// }
    /// ```
    #[wasm_bindgen]
    pub fn mask_text(input: &str) -> String {
        let result = mask(input);
        serde_json::to_string(&result).unwrap_or_else(|_| "{}".to_string())
    }

    /// 마스킹된 텍스트와 매핑 JSON을 받아 원본 복원.
    #[wasm_bindgen]
    pub fn unmask_text(masked: &str, mapping_json: &str) -> String {
        let mapping: std::collections::HashMap<String, String> =
            serde_json::from_str(mapping_json).unwrap_or_default();
        unmask(masked, &mapping)
    }

    /// 탐지만 수행 (마스킹 X) — 감사/리포트 용도.
    /// 반환: PiiMatch 배열 JSON
    #[wasm_bindgen]
    pub fn detect_text(input: &str) -> String {
        let detector = Detector::new();
        let matches = detector.detect(input);
        serde_json::to_string(&matches).unwrap_or_else(|_| "[]".to_string())
    }
}
