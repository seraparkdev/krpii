"""
Modu NER 라벨 → KrPII PII 타입 매핑.

KoELECTRA-small-v3-modu-ner 모델은 국립국어원 모두의 말뭉치 NER 태깅 기준 사용:
  PS (Person), LC (Location), OG (Organization), AF (Artifact),
  DT (Date), TI (Time), CV (Civilization), AM (Animal),
  PT (Plant), QT (Quantity), EV (Event), MT (Material), TM (Term)

PIPA / 의료법 관점에서 PII가 되는 것은:
  - PS  → PERSON (이름)
  - LC  → ADDRESS (위치 — 단, 도시명만이면 PII 약함)
  - OG  → ORGANIZATION (소속 기관 — 단독으로는 PII 아님, 이름과 조합되면 위험)

DT/TI 등은 그 자체로 PII 아님 — 마스킹 안 함.
"""

from typing import Optional

# 모델 라벨 → 우리 PII 타입
LABEL_TO_PII: dict[str, str] = {
    "PS": "PERSON",           # 인명
    "LC": "ADDRESS",          # 주소/위치 — 보수적으로 PII 처리
    "OG": "ORGANIZATION",     # 조직명 — 의료기관/병원 등 민감 가능
    # 나머지는 PII 아님 — None으로 매핑 안 함
}

# 각 PII 타입별 최소 신뢰도 (모델 신뢰도 임계값)
MIN_CONFIDENCE: dict[str, float] = {
    "PERSON": 0.75,        # 이름 오탐이 잦으므로 보수적
    "ADDRESS": 0.80,       # 일반 명사와 충돌 잦음
    "ORGANIZATION": 0.85,  # "회사", "병원" 같은 일반어 제외
}


def map_label(model_label: str) -> Optional[str]:
    """모델 라벨(BIO 태그 포함)을 우리 PII 타입으로 변환.

    입력 예: "B-PS", "I-LC", "B-OG"
    출력 예: "PERSON", "ADDRESS", "ORGANIZATION", None
    """
    # B- 또는 I- 접두사 제거
    if model_label in ("O", ""):
        return None
    parts = model_label.split("-", 1)
    tag = parts[1] if len(parts) == 2 else parts[0]
    return LABEL_TO_PII.get(tag)
