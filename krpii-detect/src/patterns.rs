//! 한국 PII 정규식 패턴 모음.
//!
//! 모든 패턴은 once_cell::Lazy로 한 번만 컴파일되어 호출당 비용 0.
//! Workers cold start 시에만 패턴 컴파일 비용 발생.

use once_cell::sync::Lazy;
use regex::Regex;

/// 주민등록번호: YYMMDD-GHIJKLX
/// - 하이픈 선택적
/// - 7번째 자리(성별)는 1~8만 매치 (오탐 줄이기)
pub static RRN_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{6}[-\s]?[1-8]\d{6})(?:[^0-9]|$)")
        .expect("RRN regex compile failed")
});

/// 외국인등록번호: YYMMDD-GHIJKLX
/// - 7번째 자리는 5~8만 매치
pub static ARN_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{6}[-\s]?[5-8]\d{6})(?:[^0-9]|$)")
        .expect("ARN regex compile failed")
});

/// 사업자등록번호: XXX-XX-XXXXX (10자리)
pub static BRN_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{3}[-\s]?\d{2}[-\s]?\d{5})(?:[^0-9]|$)")
        .expect("BRN regex compile failed")
});

/// 법인등록번호: XXXXXX-XXXXXXX (13자리, 주민번호와 형태 비슷하지만 7번째 자리가 0,1)
pub static CRN_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{6}[-\s]?[01]\d{6})(?:[^0-9]|$)")
        .expect("CRN regex compile failed")
});

/// 운전면허번호: XX-XX-XXXXXX-XX 또는 도시명-XX-XXXXXX-XX (이전 형식)
/// 신형: 110-21-123456-89 같은 형태
pub static DRIVER_LICENSE_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{2,3}[-\s]?\d{2}[-\s]?\d{6}[-\s]?\d{2})(?:[^0-9]|$)")
        .expect("Driver license regex compile failed")
});

/// 한국 여권번호: M12345678 (영문 1글자 + 8자리 숫자, 신형) 또는 옛 형식
pub static PASSPORT_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b([MSRODG]\d{8})\b").expect("Passport regex compile failed")
});

/// 한국 휴대전화번호: 010/011/016/017/018/019
pub static PHONE_MOBILE_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(01[016789][-\s.]?\d{3,4}[-\s.]?\d{4})(?:[^0-9]|$)")
        .expect("Mobile phone regex compile failed")
});

/// 한국 일반전화번호: 02, 031-064 (지역번호) + 7~8자리
pub static PHONE_LANDLINE_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(0(?:2|3[1-3]|4[1-4]|5[1-5]|6[1-4])[-\s.]?\d{3,4}[-\s.]?\d{4})(?:[^0-9]|$)")
        .expect("Landline regex compile failed")
});

/// 신용카드 번호: 13~19자리, 하이픈/공백 허용
pub static CREDIT_CARD_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{1,7})(?:[^0-9]|$)")
        .expect("Credit card regex compile failed")
});

/// 한국 은행 계좌번호 (보수적: 9~14자리 숫자, 하이픈 허용)
/// 컨텍스트 키워드와 함께 사용해야 오탐 줄임
pub static BANK_ACCOUNT_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{3}[-\s]?\d{2,6}[-\s]?\d{2,7}(?:[-\s]?\d{1,4})?)(?:[^0-9]|$)")
        .expect("Bank account regex compile failed")
});

/// 이메일 주소 (RFC 5322 단순화 버전)
pub static EMAIL_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b")
        .expect("Email regex compile failed")
});

/// IPv4 주소
pub static IPV4_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b((?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?))\b")
        .expect("IPv4 regex compile failed")
});

/// 건강보험증번호 (11자리 숫자, 보수적 — 컨텍스트 필수)
pub static HEALTH_INSURANCE_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[^0-9])(\d{11})(?:[^0-9]|$)")
        .expect("Health insurance regex compile failed")
});

/// 한국 우편번호 (5자리, 2015년 이후)
pub static POSTAL_CODE_PATTERN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b(\d{5})\b").expect("Postal regex compile failed")
});

/// 컨텍스트 키워드 — 주변에 이게 있으면 신뢰도 ↑
pub mod context {
    pub const RRN_KEYWORDS: &[&str] = &[
        "주민번호", "주민등록번호", "주민등록", "RRN", "Resident Registration",
        "내국인", "주민",
    ];
    pub const ARN_KEYWORDS: &[&str] = &[
        "외국인등록번호", "외국인", "ARN", "Alien Registration",
    ];
    pub const BRN_KEYWORDS: &[&str] = &[
        "사업자번호", "사업자등록번호", "사업자등록", "사업자",
        "BRN", "Business Registration",
    ];
    pub const CRN_KEYWORDS: &[&str] = &[
        "법인번호", "법인등록번호", "법인",
    ];
    pub const DRIVER_LICENSE_KEYWORDS: &[&str] = &[
        "면허", "운전면허", "면허증", "면허번호",
    ];
    pub const PASSPORT_KEYWORDS: &[&str] = &[
        "여권", "여권번호", "Passport",
    ];
    pub const BANK_ACCOUNT_KEYWORDS: &[&str] = &[
        "계좌", "계좌번호", "예금", "통장", "은행",
        "국민", "신한", "우리", "하나", "농협", "기업", "카카오뱅크", "토스뱅크", "케이뱅크",
    ];
    pub const HEALTH_INSURANCE_KEYWORDS: &[&str] = &[
        "건강보험", "보험증", "건보",
    ];
    pub const POSTAL_CODE_KEYWORDS: &[&str] = &[
        "우편번호", "우편", "Postal",
    ];

    /// 주어진 텍스트의 특정 위치 근처(앞뒤 30자)에 키워드가 있는지
    pub fn has_context(text: &str, position: usize, keywords: &[&str]) -> bool {
        let window_start = position.saturating_sub(30);
        let window_end = (position + 30).min(text.len());
        // UTF-8 안전한 슬라이스 — 경계가 char boundary 아닐 수 있음
        let safe_start = adjust_to_char_boundary(text, window_start, false);
        let safe_end = adjust_to_char_boundary(text, window_end, true);
        let window = &text[safe_start..safe_end];
        keywords.iter().any(|k| window.contains(k))
    }

    /// UTF-8 char boundary로 인덱스 조정
    fn adjust_to_char_boundary(text: &str, idx: usize, round_up: bool) -> usize {
        if idx >= text.len() {
            return text.len();
        }
        let mut i = idx;
        loop {
            if text.is_char_boundary(i) {
                return i;
            }
            if round_up {
                i += 1;
                if i >= text.len() {
                    return text.len();
                }
            } else {
                if i == 0 {
                    return 0;
                }
                i -= 1;
            }
        }
    }
}
