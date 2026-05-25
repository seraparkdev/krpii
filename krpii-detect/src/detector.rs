//! 메인 PII 탐지 엔진.
//!
//! 사용 예:
//! ```ignore
//! let detector = Detector::new();
//! let matches = detector.detect("연락처: 010-1234-5678, 주민번호 800101-1234567");
//! ```

use crate::checksum::*;
use crate::patterns::*;
use crate::types::*;

pub struct Detector {
    options: DetectOptions,
}

impl Detector {
    pub fn new() -> Self {
        Self {
            options: DetectOptions::default(),
        }
    }

    pub fn with_options(options: DetectOptions) -> Self {
        Self { options }
    }

    /// 텍스트에서 모든 PII를 탐지하고 위치/타입/신뢰도를 반환.
    /// 중복 영역은 우선순위에 따라 해소됨 (RRN > ARN > CRN 등).
    pub fn detect(&self, text: &str) -> Vec<PiiMatch> {
        let mut matches = Vec::new();

        // 우선순위 높은 순으로 탐지 (긴 매치 / 체크섬 강한 것 먼저)
        self.detect_rrn(text, &mut matches);
        self.detect_arn(text, &mut matches);
        self.detect_crn(text, &mut matches);
        self.detect_brn(text, &mut matches);
        self.detect_driver_license(text, &mut matches);
        self.detect_passport(text, &mut matches);
        self.detect_credit_card(text, &mut matches);
        self.detect_phone_mobile(text, &mut matches);
        self.detect_phone_landline(text, &mut matches);
        self.detect_email(text, &mut matches);
        self.detect_ipv4(text, &mut matches);
        self.detect_bank_account(text, &mut matches);
        self.detect_health_insurance(text, &mut matches);

        // 엔티티 타입 필터링
        if let Some(allowed) = &self.options.entity_types {
            matches.retain(|m| allowed.contains(&m.entity_type));
        }

        // 신뢰도 컷
        matches.retain(|m| m.score() >= self.options.min_confidence);

        // 중복 영역 해소: 같은 영역이 여러 타입에 잡혔으면 우선순위 높은 거 1개만
        resolve_overlaps(&mut matches);

        // 위치순 정렬 (마스킹 시 인덱스 안전하게 다루려고 오름차순)
        matches.sort_by_key(|m| m.start);
        matches
    }

    fn detect_rrn(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in RRN_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                let matched = m.as_str().to_string();
                let confidence = match validate_rrn_checksum(&matched) {
                    Some(true) => {
                        if context::has_context(text, m.start(), context::RRN_KEYWORDS) {
                            Confidence::HighWithContext
                        } else {
                            Confidence::ChecksumValid
                        }
                    }
                    Some(false) => {
                        if !self.options.include_checksum_failed {
                            continue;
                        }
                        if context::has_context(text, m.start(), context::RRN_KEYWORDS) {
                            Confidence::HighWithContext
                        } else {
                            Confidence::ChecksumFailed
                        }
                    }
                    None => continue, // 형식 자체가 잘못됨 (날짜 무효 등)
                };
                out.push(PiiMatch {
                    entity_type: EntityType::Rrn,
                    start: m.start(),
                    end: m.end(),
                    matched_text: matched,
                    confidence,
                });
            }
        }
    }

    fn detect_arn(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in ARN_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                let matched = m.as_str().to_string();
                let confidence = match validate_arn_checksum(&matched) {
                    Some(true) => Confidence::ChecksumValid,
                    Some(false) => {
                        if !self.options.include_checksum_failed {
                            continue;
                        }
                        if context::has_context(text, m.start(), context::ARN_KEYWORDS) {
                            Confidence::HighWithContext
                        } else {
                            Confidence::ChecksumFailed
                        }
                    }
                    None => continue,
                };
                out.push(PiiMatch {
                    entity_type: EntityType::Arn,
                    start: m.start(),
                    end: m.end(),
                    matched_text: matched,
                    confidence,
                });
            }
        }
    }

    fn detect_brn(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in BRN_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                let matched = m.as_str().to_string();
                let confidence = match validate_brn_checksum(&matched) {
                    Some(true) => {
                        if context::has_context(text, m.start(), context::BRN_KEYWORDS) {
                            Confidence::HighWithContext
                        } else {
                            Confidence::ChecksumValid
                        }
                    }
                    // BRN은 체크섬 강제 — 통과 못하면 다른 10자리 숫자일 가능성 큼
                    _ => continue,
                };
                out.push(PiiMatch {
                    entity_type: EntityType::Brn,
                    start: m.start(),
                    end: m.end(),
                    matched_text: matched,
                    confidence,
                });
            }
        }
    }

    fn detect_crn(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in CRN_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                let matched = m.as_str().to_string();
                if let Some(true) = validate_crn_checksum(&matched) {
                    let confidence = if context::has_context(text, m.start(), context::CRN_KEYWORDS)
                    {
                        Confidence::HighWithContext
                    } else {
                        Confidence::ChecksumValid
                    };
                    out.push(PiiMatch {
                        entity_type: EntityType::Crn,
                        start: m.start(),
                        end: m.end(),
                        matched_text: matched,
                        confidence,
                    });
                }
                // 체크섬 실패 시 무시 (RRN과 형태 비슷해서 충돌 방지)
            }
        }
    }

    fn detect_driver_license(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in DRIVER_LICENSE_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                // 컨텍스트 키워드 없으면 오탐 위험 큼 — 컨텍스트 있을 때만 보고
                if !context::has_context(text, m.start(), context::DRIVER_LICENSE_KEYWORDS) {
                    continue;
                }
                out.push(PiiMatch {
                    entity_type: EntityType::DriverLicense,
                    start: m.start(),
                    end: m.end(),
                    matched_text: m.as_str().to_string(),
                    confidence: Confidence::HighWithContext,
                });
            }
        }
    }

    fn detect_passport(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in PASSPORT_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                let confidence =
                    if context::has_context(text, m.start(), context::PASSPORT_KEYWORDS) {
                        Confidence::HighWithContext
                    } else {
                        Confidence::PatternOnly
                    };
                out.push(PiiMatch {
                    entity_type: EntityType::Passport,
                    start: m.start(),
                    end: m.end(),
                    matched_text: m.as_str().to_string(),
                    confidence,
                });
            }
        }
    }

    fn detect_credit_card(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in CREDIT_CARD_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                let matched = m.as_str().to_string();
                match validate_luhn(&matched) {
                    Some(true) => {
                        out.push(PiiMatch {
                            entity_type: EntityType::CreditCard,
                            start: m.start(),
                            end: m.end(),
                            matched_text: matched,
                            confidence: Confidence::ChecksumValid,
                        });
                    }
                    _ => continue, // Luhn 실패면 거의 무조건 다른 숫자
                }
            }
        }
    }

    fn detect_phone_mobile(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in PHONE_MOBILE_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                out.push(PiiMatch {
                    entity_type: EntityType::PhoneMobile,
                    start: m.start(),
                    end: m.end(),
                    matched_text: m.as_str().to_string(),
                    confidence: Confidence::PatternOnly,
                });
            }
        }
    }

    fn detect_phone_landline(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in PHONE_LANDLINE_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                out.push(PiiMatch {
                    entity_type: EntityType::PhoneLandline,
                    start: m.start(),
                    end: m.end(),
                    matched_text: m.as_str().to_string(),
                    confidence: Confidence::PatternOnly,
                });
            }
        }
    }

    fn detect_email(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in EMAIL_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                out.push(PiiMatch {
                    entity_type: EntityType::Email,
                    start: m.start(),
                    end: m.end(),
                    matched_text: m.as_str().to_string(),
                    confidence: Confidence::PatternOnly,
                });
            }
        }
    }

    fn detect_ipv4(&self, text: &str, out: &mut Vec<PiiMatch>) {
        for caps in IPV4_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                out.push(PiiMatch {
                    entity_type: EntityType::Ipv4,
                    start: m.start(),
                    end: m.end(),
                    matched_text: m.as_str().to_string(),
                    confidence: Confidence::PatternOnly,
                });
            }
        }
    }

    fn detect_bank_account(&self, text: &str, out: &mut Vec<PiiMatch>) {
        // 계좌번호는 컨텍스트 키워드 필수 (안 그러면 오탐 폭증)
        for caps in BANK_ACCOUNT_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                if context::has_context(text, m.start(), context::BANK_ACCOUNT_KEYWORDS) {
                    out.push(PiiMatch {
                        entity_type: EntityType::BankAccount,
                        start: m.start(),
                        end: m.end(),
                        matched_text: m.as_str().to_string(),
                        confidence: Confidence::HighWithContext,
                    });
                }
            }
        }
    }

    fn detect_health_insurance(&self, text: &str, out: &mut Vec<PiiMatch>) {
        // 건강보험증번호는 컨텍스트 키워드 필수
        for caps in HEALTH_INSURANCE_PATTERN.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                if context::has_context(text, m.start(), context::HEALTH_INSURANCE_KEYWORDS) {
                    out.push(PiiMatch {
                        entity_type: EntityType::HealthInsurance,
                        start: m.start(),
                        end: m.end(),
                        matched_text: m.as_str().to_string(),
                        confidence: Confidence::HighWithContext,
                    });
                }
            }
        }
    }
}

impl Default for Detector {
    fn default() -> Self {
        Self::new()
    }
}

/// 엔티티 타입별 우선순위 — 같은 영역에서 충돌 시 높은 값이 이김
fn priority(t: EntityType) -> u8 {
    match t {
        EntityType::Rrn => 100,
        EntityType::Arn => 95,
        EntityType::Crn => 90,
        EntityType::CreditCard => 85,
        EntityType::Brn => 80,
        EntityType::DriverLicense => 75,
        EntityType::Passport => 70,
        EntityType::HealthInsurance => 65,
        EntityType::BankAccount => 60,
        EntityType::PhoneMobile => 55,
        EntityType::PhoneLandline => 50,
        EntityType::Email => 45,
        EntityType::Ipv4 => 40,
        EntityType::Ipv6 => 40,
        EntityType::PostalCode => 10,
    }
}

/// 두 매치 span이 겹치면 우선순위 높은 거 1개만 남김
fn resolve_overlaps(matches: &mut Vec<PiiMatch>) {
    if matches.len() < 2 {
        return;
    }
    matches.sort_by(|a, b| {
        a.start
            .cmp(&b.start)
            .then(priority(b.entity_type).cmp(&priority(a.entity_type)))
    });

    let mut kept: Vec<PiiMatch> = Vec::with_capacity(matches.len());
    for m in matches.drain(..) {
        match kept.last() {
            Some(last) if m.start < last.end => {
                // 겹침: 우선순위 비교
                if priority(m.entity_type) > priority(last.entity_type)
                    || (priority(m.entity_type) == priority(last.entity_type)
                        && m.score() > last.score())
                {
                    *kept.last_mut().unwrap() = m;
                }
            }
            _ => kept.push(m),
        }
    }
    *matches = kept;
}
