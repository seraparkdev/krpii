# KrPII Gateway

한국 PII 컴플라이언스 게이트웨이. OpenAI/Anthropic API 앞단에서 동작하는 Cloudflare Workers 프록시.

## 핵심 가치

- **한 줄 통합**: `base_url`만 바꾸면 OpenAI/Anthropic SDK 그대로 사용
- **한국 특화 PII**: 주민번호·외국인등록번호·사업자번호·계좌·의료ID 등 자동 마스킹
- **데이터 한국 체류**: Cloudflare Korea POP + 봉투 암호화
- **PIPA·의료법·금융보안 감사 로그**: PII 원본 절대 저장 X, 메타데이터만

## 빠른 시작 (사용자 입장)

### Python (OpenAI SDK)
```python
from openai import OpenAI

client = OpenAI(
    api_key="kp_xxxxxxxxxxxxxx",         # KrPII 가상 키
    base_url="https://api.krpii.io/v1",  # ← 이것만 변경
)

resp = client.chat.completions.create(
    model="gpt-5.4-mini",
    messages=[{"role": "user", "content": "환자 800101-1234567 의 처방 분석해줘"}],
)
# 게이트웨이가 자동으로:
# 1) 주민번호 → ${RRN_001} 마스킹
# 2) OpenAI에 마스킹된 요청 전송
# 3) 응답에서 ${RRN_001} → 800101-1234567 복원
# 4) 감사 로그 기록 (PII 원본 X)
print(resp.choices[0].message.content)
```

### Python (Anthropic SDK)
```python
from anthropic import Anthropic

client = Anthropic(
    api_key="kp_xxxxxxxxxxxxxx",
    base_url="https://api.krpii.io",
)
msg = client.messages.create(
    model="claude-sonnet-4-6",
    max_tokens=1024,
    messages=[{"role": "user", "content": "사업자 220-81-83676 분석해줘"}],
)
```

### Node.js
```typescript
import OpenAI from "openai";
const client = new OpenAI({
  apiKey: "kp_xxx",
  baseURL: "https://api.krpii.io/v1",
});
```

## 보안 모델

### 데이터가 어떻게 처리되나
```
[사용자 앱]
   ↓ kp_xxx + 한국 PII 포함 텍스트
[KrPII Gateway, Cloudflare ICN POP]
   ├─ 1) 가상키→실제키 (봉투 복호화, 메모리 only)
   ├─ 2) PII 탐지 (Stage 1+2+3)
   ├─ 3) 토큰 치환 (${RRN_001}, ${EMAIL_001} ...)
   ├─ 4) 매핑 KV에 봉투 암호화 저장 (TTL 1h)
   ├─ 5) 감사 로그 D1 (메타데이터만)
   ↓ 마스킹된 텍스트 + 실제키
[OpenAI / Anthropic]
   ↓ 응답 (마스킹 토큰 보존됨)
[KrPII Gateway]
   ├─ 6) 매핑 복호화
   ├─ 7) 토큰 → 원본 복원
   ↓ 원본 복원된 응답
[사용자 앱]
```

### 우리가 절대 저장하지 않는 것
- 사용자가 보낸 프롬프트 원본 (메모리에서만 처리)
- LLM 응답 원본
- PII 원본 값 (감사 로그에는 타입+개수만)

### 우리가 저장하는 것 (모두 암호화)
- 사용자 실제 API 키 — `KEYS_KV`에 봉투 암호화 (KEK는 env secret)
- 토큰→원본 매핑 — `MAPPINGS_KV`에 봉투 암호화, TTL 1시간
- 감사 이벤트 — `AUDIT_DB` (D1), 원본 PII 없음

## 동작 모드

가상 키 발급 시 다음 옵션 선택 가능:

### Detection Mode
| 모드 | 사용 | 지연 | 정확도 |
|---|---|---|---|
| `fast` | Stage 1만 (정규식+체크섬) | ~5ms | RRN/ARN/BRN/카드 정확, 이름/주소 미탐지 |
| `balanced` | Stage 1 + Stage 2 (한국어 NER) | ~100ms | 이름·주소·기관까지 |
| `thorough` | Stage 1 + 2 + Stage 3 (LLM 폴백) | ~600ms | 최대 정확도 |

### Block on PII
- `false` (기본): PII 발견 시 마스킹하고 진행
- `true`: PII 발견 시 요청 즉시 차단 + 감사 로그

## 스트리밍 처리

PII가 발견된 요청이 `stream: true`로 들어오면:
- **자동 다운그레이드**: 비스트리밍으로 처리 후 단일 SSE 청크로 반환
- 응답 헤더 `X-KrPII-Downgraded: pii-detected` 추가

이유: 스트리밍 중 토큰 경계에서 `${RRN_001}` 같은 마스킹 토큰이 잘리면 복원 실패 위험.
PII 없는 요청은 정상 스트리밍 패스스루.

## 로컬 개발 셋업

```bash
# 1) 의존성 설치
npm install

# 2) Cloudflare 계정 로그인
npx wrangler login

# 3) KV / D1 생성
npx wrangler kv:namespace create KEYS_KV
npx wrangler kv:namespace create MAPPINGS_KV
npx wrangler d1 create krpii-audit

# wrangler.toml 의 placeholder id들을 출력값으로 교체

# 4) 스키마 적용
npx wrangler d1 execute krpii-audit --file=./schema.sql

# 5) Master Key 생성 + 등록
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
npx wrangler secret put KRPII_MASTER_KEY
# (위 출력값 붙여넣기)

npx wrangler secret put NER_API_KEY
# (Fly.io NER 서비스 API 키)

# 6) 로컬 실행
npm run dev

# 7) 배포
npm run deploy
```

## 가상 키 발급 (관리자)

가상 키 발급/관리는 별도 대시보드 (Next.js) 또는 CLI 스크립트로:

```typescript
// 예: 새 가상 키 발급
const realKey = "sk-xxx...";  // 사용자가 안전하게 입력
const encryptedRealKey = await encryptEnvelope(realKey, MASTER_KEY);

const vKey = `kp_${crypto.randomUUID().replace(/-/g, "")}`;

await KEYS_KV.put(`vkey:${vKey}`, JSON.stringify({
  id: vKey,
  user_id: user.id,
  upstream: "openai",
  encrypted_real_key: encryptedRealKey,
  detection_mode: "balanced",
  block_on_pii: false,
  daily_budget_microcents: null,
  status: "active",
}));

return vKey; // 사용자에게 제공
```

## 컴플라이언스 매핑

| 규제 | 우리 대응 |
|---|---|
| PIPA 제25조 (개인정보 처리위탁) | DPA 제공, 데이터 한국 체류 |
| PIPA 제29조 (안전조치 의무) | 봉투 암호화 (AES-256-GCM), TLS 1.3 |
| PIPA 제31조 (개인정보 처리방침) | 처리 항목 명시, 보관 기간 1시간 |
| 의료법 제21조 (기록열람 제한) | PII 자동 마스킹 + 감사 로그 |
| 금융보안원 LLM 가이드라인 | PII 마스킹 + 데이터 체류 보증 |

## 라이선스
MIT
