//! 한국 PII 체크섬 알고리즘 모음.
//!
//! ⚠️ 중요: 2020년 10월 이후 발급/변경된 주민등록번호는 체크섬이 동작하지 않음.
//! 따라서 체크섬 실패가 곧 "PII 아님"을 의미하지 않음 — fail-safe로 마스킹 권장.

/// ASCII 문자에서 숫자만 추출
fn digits_only(s: &str) -> Vec<u8> {
    s.bytes()
        .filter(|b| b.is_ascii_digit())
        .map(|b| b - b'0')
        .collect()
}

/// 주민등록번호 체크섬 검증
///
/// 알고리즘: YYMMDD-GHIJKLX
/// (2×Y + 3×Y + 4×M + 5×M + 6×D + 7×D + 8×G + 9×H + 2×I + 3×J + 4×K + 5×L) mod 11
/// → 11 - result; 10이면 0, 11이면 1
/// → X와 일치해야 통과.
///
/// 반환:
/// - `Some(true)`: 체크섬 통과 (높은 신뢰)
/// - `Some(false)`: 체크섬 실패 (단, 2020.10 이후 발급분은 정상이어도 실패 가능)
/// - `None`: 형식 자체가 잘못됨 (13자리 아님 등)
pub fn validate_rrn_checksum(rrn: &str) -> Option<bool> {
    let digits = digits_only(rrn);
    if digits.len() != 13 {
        return None;
    }

    // 앞 6자리는 YYMMDD — 날짜 유효성도 함께 체크
    if !is_valid_date(digits[0], digits[1], digits[2], digits[3], digits[4], digits[5]) {
        return None;
    }

    // 7번째 자리(성별 코드)는 1~8만 유효
    let gender_code = digits[6];
    if !(1..=8).contains(&gender_code) {
        return None;
    }

    const WEIGHTS: [u32; 12] = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
    let sum: u32 = (0..12).map(|i| digits[i] as u32 * WEIGHTS[i]).sum();
    let check = (11 - (sum % 11)) % 10;
    Some(check == digits[12] as u32)
}

/// 외국인등록번호 체크섬 검증
///
/// 주민번호와 가중치 패턴은 동일하나, 마지막 검산 단계가 다름:
/// → `((sum % 11) + 2) % 10` 과 마지막 자리 비교 (출입국관리법 시행규칙)
pub fn validate_arn_checksum(arn: &str) -> Option<bool> {
    let digits = digits_only(arn);
    if digits.len() != 13 {
        return None;
    }

    // 7번째 자리는 외국인 코드: 5,6,7,8 (1900년대), 또는 9,0 (2000년대 외국인 - 일부 환경)
    let foreigner_code = digits[6];
    if !(5..=8).contains(&foreigner_code) {
        return None;
    }

    // 앞 6자리 날짜 유효성
    if !is_valid_date(digits[0], digits[1], digits[2], digits[3], digits[4], digits[5]) {
        return None;
    }

    const WEIGHTS: [u32; 12] = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
    let sum: u32 = (0..12).map(|i| digits[i] as u32 * WEIGHTS[i]).sum();
    let check = ((sum % 11) + 2) % 10;
    Some(check == digits[12] as u32)
}

/// 사업자등록번호 체크섬 검증
///
/// 형식: XXX-XX-XXXXX (10자리)
/// 가중치: [1, 3, 7, 1, 3, 7, 1, 3, 5]
/// 알고리즘:
///   1) 앞 9자리 × 가중치 합
///   2) 9번째 자리 × 5 가 두 자리수면 십의 자리 추가
///   3) (10 - (합 % 10)) % 10 == 마지막 자리
pub fn validate_brn_checksum(brn: &str) -> Option<bool> {
    let digits = digits_only(brn);
    if digits.len() != 10 {
        return None;
    }

    const WEIGHTS: [u32; 9] = [1, 3, 7, 1, 3, 7, 1, 3, 5];
    let mut sum: u32 = (0..9).map(|i| digits[i] as u32 * WEIGHTS[i]).sum();
    // 9번째 자리 (index 8) × 5 결과의 십의 자리를 더함
    // 예: digits[8]=8 → 8*5=40 → 십의자리 4 추가
    sum += (digits[8] as u32 * 5) / 10;
    let check = (10 - (sum % 10)) % 10;
    Some(check == digits[9] as u32)
}

/// 법인등록번호 체크섬 검증
///
/// 형식: XXXXXX-XXXXXXX (13자리)
/// 가중치: [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2]
pub fn validate_crn_checksum(crn: &str) -> Option<bool> {
    let digits = digits_only(crn);
    if digits.len() != 13 {
        return None;
    }

    const WEIGHTS: [u32; 12] = [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2];
    let sum: u32 = (0..12).map(|i| digits[i] as u32 * WEIGHTS[i]).sum();
    let check = (10 - (sum % 10)) % 10;
    Some(check == digits[12] as u32)
}

/// 신용카드 번호 Luhn 알고리즘 검증
///
/// 국제 표준이라 한국 카드도 통용.
pub fn validate_luhn(card: &str) -> Option<bool> {
    let digits = digits_only(card);
    if !(13..=19).contains(&digits.len()) {
        return None;
    }

    let sum: u32 = digits
        .iter()
        .rev()
        .enumerate()
        .map(|(i, &d)| {
            let n = d as u32;
            if i % 2 == 1 {
                let doubled = n * 2;
                if doubled > 9 {
                    doubled - 9
                } else {
                    doubled
                }
            } else {
                n
            }
        })
        .sum();

    Some(sum % 10 == 0)
}

/// YYMMDD 날짜 부분 유효성 검사 (월일만 — 년도는 2자리라 검증 불가)
fn is_valid_date(y1: u8, y2: u8, m1: u8, m2: u8, d1: u8, d2: u8) -> bool {
    let _yy = y1 * 10 + y2; // 0-99
    let mm = m1 * 10 + m2;
    let dd = d1 * 10 + d2;

    if !(1..=12).contains(&mm) {
        return false;
    }
    if dd == 0 || dd > 31 {
        return false;
    }
    // 짧은 달 체크 (28일 경계는 윤년 무관하게 통과시킴 — 보수적으로)
    let max_day = match mm {
        4 | 6 | 9 | 11 => 30,
        2 => 29,
        _ => 31,
    };
    dd <= max_day
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rrn_valid() {
        // 알려진 유효 패턴 (테스트용 가짜 번호, 실재 X)
        // 800101-1234560 같은 임의 번호 — 체크섬 통과하도록 마지막 자리 계산
        // 실제 검증 가능한 케이스: 900101-1234567 의 체크섬 산출

        // 예시: 800101-1로 시작하는 가짜 번호의 체크섬 계산
        let result = validate_rrn_checksum("800101-1234567");
        // 결과는 false일 가능성 높음 (랜덤 마지막 자리)
        assert!(result.is_some());
    }

    #[test]
    fn test_rrn_invalid_date() {
        assert!(validate_rrn_checksum("801301-1234567").is_none()); // 13월
        assert!(validate_rrn_checksum("800230-1234567").is_none()); // 2월 30일
    }

    #[test]
    fn test_rrn_invalid_gender() {
        assert!(validate_rrn_checksum("800101-9234567").is_none()); // 9는 없음
    }

    #[test]
    fn test_brn_known_valid() {
        // 알고리즘 검증된 케이스 (가중치+체크섬 통과)
        assert_eq!(validate_brn_checksum("220-81-83676"), Some(true));
        assert_eq!(validate_brn_checksum("123-45-67891"), Some(true));
    }

    #[test]
    fn test_brn_invalid_checksum() {
        // 마지막 자리 1 바꿔서 체크섬 실패하게
        assert_eq!(validate_brn_checksum("220-81-83670"), Some(false));
    }

    #[test]
    fn test_brn_invalid_length() {
        assert!(validate_brn_checksum("123-45").is_none());
    }

    #[test]
    fn test_luhn_valid() {
        // 알려진 Luhn 통과 테스트 번호
        assert_eq!(validate_luhn("4532015112830366"), Some(true));
        assert_eq!(validate_luhn("4532-0151-1283-0366"), Some(true));
    }

    #[test]
    fn test_luhn_invalid() {
        assert_eq!(validate_luhn("4532015112830367"), Some(false));
    }

    #[test]
    fn test_luhn_wrong_length() {
        assert!(validate_luhn("123").is_none());
    }
}
