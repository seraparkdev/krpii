# KrPII NER Service (Stage 2)

KrPII Gateway의 Stage 2 — 한국어 NER + 의료/금융 도메인 룰.

**역할**: Cloudflare Workers (Stage 1)가 정규식+체크섬으로 못 잡는 PII를 추출.
- 인명 (이름)
- 주소
- 조직명
- 환자 ID, 처방 번호, 임상시험 ID
- 진단 코드 (의료 컨텍스트 있을 때만)
- 가상자산 지갑 주소

## 아키텍처 위치

```
[Gateway / Cloudflare Workers]
    │
    │  POST /detect
    │  { "text": "환자 홍길동님은..." }
    ↓
[NER Service / Fly.io NRT]
    ├─ KoELECTRA-small-v3-modu-ner  (인명/주소/조직)
    └─ Domain Rules (의료/금융 정규식)
    │
    ↓
[Gateway] 결과 받아서 Stage 1과 병합 → 마스킹
```

## 모델 선택 근거

| 모델 | 크기 | F1 | 선택? |
|---|---|---|---|
| Leo97/KoELECTRA-small-v3-modu-ner | ~60MB | 0.83 | ✅ |
| KLUE/RoBERTa-base-NER | ~500MB | 0.91 | ❌ 메모리 |
| GLiNER-ko | ~200MB | varies | ❌ 느림 |
| LLM API | - | 높음 | ❌ 비용/데이터체류 |

**1인 운영 + 256-512MB RAM + CPU only** 환경에서 small 모델이 유일한 답.

부족한 정확도는:
1. 의료/금융 **도메인 룰** 보강
2. **컨텍스트 키워드**로 신뢰도 부스팅
3. Gateway 측에서 **Stage 1 정규식이 이미 처리** (RRN, BRN, 카드 등)

## 로컬 개발

```bash
# 1) 의존성 설치 (venv 추천)
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"

# CPU torch (이미지 가벼움)
pip install torch --index-url https://download.pytorch.org/whl/cpu

# 2) 로컬 실행
NER_API_KEY=dev-key uvicorn app.main:app --reload --port 8080

# 3) 테스트
pytest tests/ -v

# 4) 수동 호출
curl -X POST http://localhost:8080/detect \
  -H "Content-Type: application/json" \
  -H "X-API-Key: dev-key" \
  -d '{"text":"홍길동님은 서울대병원 환자입니다. 차트번호 C-12345"}'
```

기대 응답:
```json
{
  "matches": [
    { "entity_type": "PERSON", "start": 0, "end": 3, "matched_text": "홍길동", "confidence": 0.98, "source": "ner" },
    { "entity_type": "ORGANIZATION", "start": 9, "end": 15, "matched_text": "서울대병원", "confidence": 0.92, "source": "ner" },
    { "entity_type": "PATIENT_ID", "start": 26, "end": 33, "matched_text": "C-12345", "confidence": 0.95, "source": "domain" }
  ],
  "elapsed_ms": 87
}
```

## Fly.io 배포

```bash
# 1) Fly CLI 설치
curl -L https://fly.io/install.sh | sh

# 2) 로그인 + 앱 생성
fly auth login
fly launch --no-deploy  # fly.toml 자동 생성 — 우리 건 이미 있으니 덮어쓰지 말기

# 3) Secret 등록 — Gateway와 같은 키
fly secrets set NER_API_KEY=$(openssl rand -hex 32)

# 4) 배포
fly deploy

# 5) 헬스 체크
curl https://krpii-ner.fly.dev/health
```

## 비용 (1인 운영 기준)

| 사용량 | 월 비용 (Fly.io) |
|---|---|
| 0 req (auto-stop) | $0 |
| ~10K req/월, 1 머신 256MB | ~$2 |
| ~100K req/월, 1 머신 512MB | ~$4 |
| ~1M req/월, 항상 켜진 머신 | ~$10-15 |

`auto_stop_machines = "suspend"` 설정으로 트래픽 없을 때 자동 정지.
콜드 스타트는 ~3-5초 (모델 이미지 캐시됨).

## 운영 팁

**메모리 압박 모니터링**:
```bash
fly status
fly logs | grep -i "memory\|oom"
```

OOM 발생 시:
- `TORCH_THREADS=1`로 줄임
- `memory = "1gb"`로 올림 (월 $6.40)

**캐시 활용**:
같은 텍스트가 자주 들어오면 Gateway에서 캐시. 또는 여기서 LRU 추가.

**모델 업그레이드 시나리오**:
1. MVP → small 모델 (현재)
2. 매출 발생 → base 모델 (`monologg/koelectra-base-discriminator` 파인튜닝)
3. 의료 고객 확보 → 의료 도메인 자체 파인튜닝 데이터셋 구축

## 의도적으로 안 한 것

- **GPU 사용**: 1인 운영에 비용 부담. CPU 50-200ms로 충분
- **배치 GPU 추론**: 위와 같은 이유
- **모델 quantization**: 추후 ONNX 변환 + INT8 가능. 지금은 불필요
- **Stage 3 LLM 폴백**: Gateway 측에서 처리. 여기는 NER 전담

## 라이선스

MIT
