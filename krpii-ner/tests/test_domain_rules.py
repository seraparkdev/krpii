"""
NER 서비스 단위 테스트.

NER 모델 자체는 무겁고 외부 의존이라 통합 테스트로만 검증.
이 파일은 도메인 룰 + 라벨 매핑 + 오버랩 해소 등 순수 로직만.
"""

from app.domain_rules import detect_domain_patterns
from app.labels import map_label


# ─────────────────────────────────────────────
# 라벨 매핑
# ─────────────────────────────────────────────

def test_label_mapping_person():
    assert map_label("B-PS") == "PERSON"
    assert map_label("I-PS") == "PERSON"
    assert map_label("PS") == "PERSON"


def test_label_mapping_location():
    assert map_label("B-LC") == "ADDRESS"
    assert map_label("I-LC") == "ADDRESS"


def test_label_mapping_organization():
    assert map_label("B-OG") == "ORGANIZATION"


def test_label_mapping_non_pii():
    # 날짜, 시간, 수량 등은 PII 아님
    assert map_label("B-DT") is None
    assert map_label("B-TI") is None
    assert map_label("B-QT") is None
    assert map_label("O") is None


# ─────────────────────────────────────────────
# 도메인 룰
# ─────────────────────────────────────────────

def test_patient_id_detection():
    text = "환자 ID: P12345678 의 진료기록"
    matches = detect_domain_patterns(text)
    ids = [m for m in matches if m.entity_type == "PATIENT_ID"]
    assert len(ids) == 1
    assert ids[0].text == "P12345678"


def test_patient_id_various_formats():
    cases = [
        "환자번호 12345",
        "차트번호: C-2024-001234",
        "병록번호 9876543",
        "MRN: 12345678",
    ]
    for text in cases:
        matches = detect_domain_patterns(text)
        ids = [m for m in matches if m.entity_type == "PATIENT_ID"]
        assert len(ids) >= 1, f"Failed for: {text}"


def test_prescription_detection():
    text = "처방전 번호: 20240501123456"
    matches = detect_domain_patterns(text)
    assert any(m.entity_type == "PRESCRIPTION_ID" for m in matches)


def test_clinical_trial_id():
    text = "임상시험 NCT01234567 참여"
    matches = detect_domain_patterns(text)
    assert any(m.entity_type == "CLINICAL_TRIAL_ID" for m in matches)


def test_eth_wallet():
    text = "지갑: 0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb1"
    matches = detect_domain_patterns(text)
    wallets = [m for m in matches if m.entity_type == "CRYPTO_WALLET"]
    assert len(wallets) == 1
    assert wallets[0].text.startswith("0x")


def test_diagnosis_code_with_medical_context():
    # 의료 컨텍스트 있을 때만 탐지되어야 함
    text = "환자의 진단 코드는 J45.0 입니다"
    matches = detect_domain_patterns(text)
    diag = [m for m in matches if m.entity_type == "DIAGNOSIS_CODE"]
    assert len(diag) == 1
    assert diag[0].text == "J45.0"


def test_diagnosis_code_without_medical_context():
    # 의료 컨텍스트 없으면 일반 코드일 가능성 — 미탐지
    text = "프로젝트 코드는 J45 입니다"
    matches = detect_domain_patterns(text)
    diag = [m for m in matches if m.entity_type == "DIAGNOSIS_CODE"]
    assert len(diag) == 0


def test_insurance_number():
    text = "건강보험증 번호: 1234567890"
    matches = detect_domain_patterns(text)
    assert any(m.entity_type == "HEALTH_INSURANCE" for m in matches)


def test_no_false_positives_on_clean_text():
    text = "안녕하세요. 오늘 날씨가 좋네요."
    matches = detect_domain_patterns(text)
    assert len(matches) == 0
