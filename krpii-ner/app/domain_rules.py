"""
의료/금융 도메인 패턴 보강.

NER 모델(KoELECTRA-small-v3-modu-ner)은 일반 도메인으로 학습되어
의료/금융 특수 패턴은 약함. 정규식 + 키워드 부스팅으로 보강.

⚠️ 이 모듈의 모든 패턴은 Stage 1 (Cloudflare Workers 정규식)에서
   이미 처리되는 것과 중복되지 않게 설계.
   - Stage 1: 형식 명확한 ID (주민번호, 카드 등)
   - Stage 2 도메인 룰: 형식 모호한 도메인 패턴 (병명, 약물명, 진료과 등)
"""

import re
from dataclasses import dataclass


@dataclass
class DomainMatch:
    entity_type: str
    start: int
    end: int
    text: str
    confidence: float


# 의료기관 식별 패턴 (병원명 + 환자ID 패턴)
# 예: "환자 ID: P12345678", "차트번호 C-2024-001234"
PATIENT_ID_PATTERN = re.compile(
    r"(?:환자\s*(?:ID|번호|식별번호)|차트\s*번호|병록\s*번호|MRN)\s*[:：]?\s*([A-Z]?-?\d{4,12}(?:-\d{1,6})?)",
    re.IGNORECASE,
)

# 처방전 번호
PRESCRIPTION_PATTERN = re.compile(
    r"(?:처방전?\s*(?:번호|ID)|Rx\s*#?)\s*[:：]?\s*(\d{6,15})",
    re.IGNORECASE,
)

# 임상시험 ID (CT.gov, KCT)
CLINICAL_TRIAL_PATTERN = re.compile(
    r"\b(NCT\d{8}|KCT\d{7})\b",
)

# 진단 코드 (KCD-8, ICD-10/11) — 직접적 PII는 아니지만 환자 식별 가능
DIAGNOSIS_CODE_PATTERN = re.compile(
    r"\b([A-Z]\d{2}(?:\.\d{1,2})?)\b",
)

# 보험증번호 컨텍스트 — Stage 1에선 11자리 숫자만 보지만 여기선 더 정확
INSURANCE_NUMBER_PATTERN = re.compile(
    r"(?:건강보험증\s*번호|건보\s*번호|보험\s*증\s*번호)\s*[:：]?\s*(\d{10,12})",
)

# 금융: 거래 ID, 대출번호
LOAN_NUMBER_PATTERN = re.compile(
    r"(?:대출\s*(?:번호|계좌)|약정\s*번호)\s*[:：]?\s*([A-Z0-9-]{8,20})",
)

# 가상자산 지갑 주소 (이더리움, 비트코인)
CRYPTO_WALLET_ETH = re.compile(r"\b(0x[a-fA-F0-9]{40})\b")
CRYPTO_WALLET_BTC = re.compile(r"\b([13][a-km-zA-HJ-NP-Z1-9]{25,34})\b")

# 의료 키워드 — 주변에 있으면 일반 단어를 의료 PII로 격상
MEDICAL_CONTEXT_KEYWORDS = [
    "환자", "처방", "투약", "진단", "수술", "외래", "입원", "퇴원",
    "병원", "의원", "클리닉", "병동", "진료과", "주치의",
]


def detect_domain_patterns(text: str) -> list[DomainMatch]:
    """의료/금융 도메인 특화 패턴 탐지."""
    out: list[DomainMatch] = []

    for pattern, etype, conf in [
        (PATIENT_ID_PATTERN, "PATIENT_ID", 0.95),
        (PRESCRIPTION_PATTERN, "PRESCRIPTION_ID", 0.95),
        (CLINICAL_TRIAL_PATTERN, "CLINICAL_TRIAL_ID", 0.99),
        (INSURANCE_NUMBER_PATTERN, "HEALTH_INSURANCE", 0.99),
        (LOAN_NUMBER_PATTERN, "LOAN_NUMBER", 0.95),
        (CRYPTO_WALLET_ETH, "CRYPTO_WALLET", 0.95),
        (CRYPTO_WALLET_BTC, "CRYPTO_WALLET", 0.85),
    ]:
        for m in pattern.finditer(text):
            # 캡처 그룹 1번을 우선 (라벨 부분 제외하고 ID만)
            if m.lastindex and m.lastindex >= 1:
                start, end = m.span(1)
                matched = m.group(1)
            else:
                start, end = m.span()
                matched = m.group()
            out.append(
                DomainMatch(
                    entity_type=etype,
                    start=start,
                    end=end,
                    text=matched,
                    confidence=conf,
                )
            )

    # 진단 코드는 컨텍스트에 의료 키워드 있을 때만 (오탐 방지: "A01" 같은 일반 코드)
    for m in DIAGNOSIS_CODE_PATTERN.finditer(text):
        start, end = m.span(1)
        window_start = max(0, start - 50)
        window_end = min(len(text), end + 50)
        window = text[window_start:window_end]
        if any(kw in window for kw in MEDICAL_CONTEXT_KEYWORDS):
            out.append(
                DomainMatch(
                    entity_type="DIAGNOSIS_CODE",
                    start=start,
                    end=end,
                    text=m.group(1),
                    confidence=0.85,
                )
            )

    return out


def has_medical_context(text: str, position: int, window: int = 30) -> bool:
    """주어진 위치 주변에 의료 키워드가 있는지."""
    start = max(0, position - window)
    end = min(len(text), position + window)
    snippet = text[start:end]
    return any(kw in snippet for kw in MEDICAL_CONTEXT_KEYWORDS)
