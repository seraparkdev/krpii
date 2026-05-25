# KrPII Gateway

> 🇰🇷 한국형 PII(개인정보)를 자동으로 마스킹해서 LLM API로 안전하게 전달하는 오픈소스 프록시
>
> **OpenAI / Anthropic / Gemini API 앞단에 한 줄만 추가하면 PIPA·의료법·금융보안 가이드라인 위반 위험 없이 ChatGPT/Claude를 사용할 수 있습니다.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Status: Beta](https://img.shields.io/badge/Status-Beta-orange.svg)](#)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#-기여하기)

---

## ⚠️ 면책 조항 (먼저 읽어주세요)

**이 프로젝트는 학습 및 참고용 오픈소스입니다.**

- 🚨 **실제 환경 사용 전 반드시 자체 검증을 수행하세요**
- 🚨 **PII 마스킹 정확도를 보장하지 않습니다** — 정규식과 체크섬에 한계가 있습니다
- 🚨 **법적 컴플라이언스 책임은 사용자에게 있습니다** (PIPA, 의료법, 금융보안 가이드라인 등)
- 🚨 본 소프트웨어는 MIT 라이선스에 따라 **"있는 그대로(AS IS)"** 제공되며, **어떠한 보증도 하지 않습니다**

의료/금융 등 민감한 데이터를 다루는 환경에서는 추가적인 보안 검토, 자체 데이터셋 검증, 외부 보안 감사를 수행하시기 바랍니다.

---

## 🎯 무엇을 해결하나요

한국의 의료/핀테크/법률 회사가 ChatGPT, Claude 같은 LLM을 사용하고 싶은데:

```python
# ❌ 위험: 환자 주민번호가 OpenAI 서버로 그대로 전송
response = openai.chat.completions.create(
    model="gpt-4",
    messages=[{"role": "user", "content": "환자 800101-1234567 진단 분석"}],
)
```

KrPII Gateway를 사용하면:

```python
# ✅ 안전: PII가 자동 마스킹된 후 OpenAI로 전송, 응답에서 자동 복원
client = OpenAI(
    api_key="kp_xxx",                          # 가상 키
    base_url="https://your-gateway.workers.dev/v1",  # ← base_url만 변경
)

response = client.chat.completions.create(
    model="gpt-4",
    messages=[{"role": "user", "content": "환자 800101-1234567 진단 분석"}],
)
# 내부 흐름:
# 1. "환자 ${RRN_001} 진단 분석"으로 마스킹
# 2. OpenAI 호출
# 3. 응답에서 ${RRN_001}을 다시 "800101-1234567"로 복원
# 4. 사용자에게 원본 응답 반환
```

## 🔍 탐지 가능한 한국 PII

| 카테고리 | PII 타입 | 체크섬 |
|---|---|---|
| **신분** | 주민등록번호 (RRN) | ✅ (2020.10 fail-safe) |
| | 외국인등록번호 (ARN) | ✅ |
| | 사업자등록번호 (BRN) | ✅ |
| | 법인등록번호 (CRN) | ✅ |
| | 운전면허번호 | - |
| | 여권번호 | - |
| | 인명 (NER) | - |
| **연락처** | 휴대전화 (010, 011, 016~019) | - |
| | 일반전화 (02, 031, 070 등) | - |
| | 이메일 | - |
| **금융** | 신용카드 | ✅ (Luhn) |
| | 계좌번호 | - |
| **의료** | 환자ID (차트번호) | - |
| | 처방전 번호 | - |
| | 임상시험 ID (NCT/KCT) | - |
| | 진단코드 (KCD-8, 컨텍스트) | - |
| | 건강보험증 | - |
| **기타** | 주소 (NER) | - |
| | 가상자산 지갑 | - |

## ✨ 핵심 기능

- 🇰🇷 **한국 PII 특화** — 글로벌 도구(Lakera, Presidio)가 못 잡는 한국 식별 체계
- 🔒 **체크섬 검증** — 진짜 유효한 RRN/BRN/카드만 확실히 탐지
- ⚡ **빠름** — Stage 1 정규식 처리 < 1ms (Cloudflare edge)
- 🔄 **자동 복원** — LLM 응답에서 마스킹 토큰을 원본으로 복원
- 📊 **감사 로그** — PII 원본 저장 없이 메타데이터만 기록
- 🌐 **OpenAI/Anthropic 호환** — 기존 SDK 그대로 사용 가능
- 🇰🇷 **데이터 한국 체류** — Cloudflare Korea POP (ICN1, ICN2)에서 처리
- 📦 **5개 독립 프로젝트** — 필요한 것만 골라 쓰기

## 🏗️ 아키텍처

```
[사용자 앱]
    ↓ Bearer kp_xxx
[krpii-gateway] ← Cloudflare Workers (메인 프록시)
    ├─ Stage 1: 정규식 + 체크섬 (TypeScript / Rust WASM)
    ├─ Stage 2: KoELECTRA NER (Fly.io Python)  ← 옵션
    ├─ Stage 3: LLM 폴백 (옵션)
    ↓
[OpenAI / Anthropic / Gemini]
    ↓
[응답 + 토큰 복원]
    ↓
[사용자 앱]

[krpii-dashboard] ← Next.js 관리 UI (옵션)
    └─ 가상키 발급, 사용량, 감사 로그
```

## 📦 프로젝트 구조

```
krpii/
├── krpii-detect/        Rust 라이브러리 (정규식+체크섬) → WASM
├── krpii-gateway/       Cloudflare Workers 메인 프록시  ★ 필수
├── krpii-ner/           Fly.io 한국어 NER 서버 (옵션)
├── krpii-dashboard/     Next.js 관리자 UI (옵션)
└── krpii-landing/       단일 HTML 랜딩 페이지 (옵션)
```

**최소 구성**: `krpii-gateway`만 배포해도 작동
**전체 구성**: 위 5개 모두 + Supabase + Cloudflare KV/D1

## 🚀 빠른 시작 (가장 빠른 경로)

### 옵션 A: 데모만 띄워보기 (10분)

자체 PII 마스킹 데모를 Cloudflare에 무료로 배포:

```bash
# 1. 필요 도구
# - Node.js 18+
# - Cloudflare 무료 계정

# 2. 클론
git clone https://github.com/seraparkdev/krpii.git
cd krpii/krpii-gateway

# 3. 의존성 설치
npm install

# 4. Cloudflare 로그인
npx wrangler login

# 5. KV namespaces 생성
npx wrangler kv namespace create "KEYS_KV"
npx wrangler kv namespace create "MAPPINGS_KV"
# 출력된 id 값을 wrangler.toml에 입력

# 6. D1 생성
npx wrangler d1 create krpii-audit
# 출력된 database_id를 wrangler.toml에 입력
npx wrangler d1 execute krpii-audit --remote --file=./schema.sql

# 7. 마스터 키 등록
openssl rand -base64 32 | npx wrangler secret put KRPII_MASTER_KEY

# 8. 배포
npx wrangler deploy

# 결과: https://krpii-gateway.your-name.workers.dev
```

테스트:
```bash
curl -X POST https://krpii-gateway.your-name.workers.dev/demo/detect \
  -H "Content-Type: application/json" \
  -H "X-Demo-Key: krpii-demo-2026" \
  -d '{"text":"환자 800101-1234567님이 010-1234-5678로 연락"}'
```

기대 응답:
```json
{
  "masked_text": "환자 ${RRN_001}님이 ${PHONE_MOBILE_001}로 연락",
  "detected_pii": [
    {"type": "RRN", "count": 1, "checksum_valid": false},
    {"type": "PHONE_MOBILE", "count": 1}
  ],
  "stage1_ms": 0
}
```

### 옵션 B: 실제 LLM 호출까지 (1시간)

가상 키 발급 + 봉투 암호화 흐름까지 통합. 자세한 가이드는 [SETUP.md](./SETUP.md) 참조.

## 🔧 5개 프로젝트 각각 사용법

각 프로젝트는 독립적입니다. 필요한 것만 쓰세요.

### 1. krpii-detect (Rust 라이브러리)

WASM 빌드해서 Cloudflare Workers나 다른 곳에 임베드.

```bash
cd krpii-detect
cargo install wasm-pack
wasm-pack build --target web --features wasm
# 결과: pkg/ 디렉토리
```

```rust
// 또는 순수 Rust로
use krpii_detect::{detect_pii, mask_text};

let text = "환자 800101-1234567";
let matches = detect_pii(text);
let masked = mask_text(text, &matches);
```

### 2. krpii-gateway (Cloudflare Workers) ★

위 빠른 시작 참조.

### 3. krpii-ner (Fly.io Python)

옵션 — 인명·주소·기관명 마스킹이 필요할 때만.

```bash
cd krpii-ner

# 로컬 테스트
pip install -e ".[dev]"
NER_API_KEY=dev-key uvicorn app.main:app --reload

# Fly.io 배포 (Docker 필요)
curl -L https://fly.io/install.sh | sh
fly auth login
fly launch --no-deploy
fly secrets set NER_API_KEY=$(openssl rand -hex 32)
fly deploy  # 첫 빌드 ~20분 (KoELECTRA 모델 다운로드)
```

### 4. krpii-dashboard (Next.js)

옵션 — 가상키 발급/관리 UI가 필요할 때만. Supabase 계정 필요.

```bash
cd krpii-dashboard

cp .env.example .env.local
# Supabase URL/KEY 채우기

npm install
npm run dev  # http://localhost:3000/dashboard
```

### 5. krpii-landing (HTML)

브라우저로 열기만 하면 됨:
```bash
open krpii-landing/index.html
```

또는 Cloudflare Pages / Vercel / Netlify에 정적 배포.

## 🧪 검증

### 단위 테스트

```bash
# Gateway
cd krpii-gateway && npm test
# 10/10 통과

# NER 서버
cd krpii-ner && pytest tests/
# 13/13 통과

# Rust 라이브러리
cd krpii-detect && cargo test
```

### 데모 엔드포인트로 수동 테스트

배포 후 `/demo/detect` 로 다양한 케이스 테스트 가능:
```bash
# RRN 체크섬 검증
curl ... -d '{"text":"800101-1234567"}'  # 가짜
curl ... -d '{"text":"진짜-주민번호-아무거나"}'

# 사업자번호
curl ... -d '{"text":"220-81-83676"}'  # 진짜 (네이버)

# 한 번에 여러 PII
curl ... -d '{"text":"환자 홍길동(800101-1234567), 010-1234-5678"}'
```

## ⚠️ 알려진 한계

검증된 한계입니다. 사용 전 반드시 확인하세요:

### 정확도 한계
- **NER 모델 F1 0.83** — 인명/주소 17% 놓칠 수 있음
- **2020.10 이후 RRN** — 체크섬 안 통하므로 형식만 검증 (fail-safe)
- **우회 가능** — base64 인코딩, 한글로 풀어쓰기 등 의도적 우회는 못 막음

### 기능 한계
- **스트리밍** — PII 발견 시 비스트리밍으로 자동 다운그레이드
- **이미지/PDF** — 텍스트만 처리. 멀티모달 미지원
- **컨텍스트 윈도우** — Stage 2 NER 청크 분할 (1400자 단위)

### 운영 한계
- **메모리** — Fly.io shared-cpu-1x 256MB 빠듯함 (512MB 권장)
- **콜드 스타트** — NER 서버 ~3-5초 (auto-suspend 사용시)
- **데이터 체류** — Cloudflare Korea POP이지만 100% 보장 X (CF SLA 참조)

### 법적 한계
- **컴플라이언스 보장 X** — PIPA 위반 시 책임은 사용자에게 있음
- **DPA 필요** — 의료/금융 환경 사용시 자체 DPA 계약 필요
- **자체 검증 필수** — 한국 의료 데이터셋(AI Hub 등)으로 자체 검증 권장

## 🛣️ 로드맵

이 프로젝트는 **유지보수가 활발하지 않을 수 있습니다**. 다음 기능들은 *기여를 환영*:

- [ ] Gemini API 통합 (Google AI Studio OpenAI 호환 엔드포인트)
- [ ] Rust WASM Gateway 통합 (현재 TypeScript 폴백)
- [ ] NER 서버 + Gateway 연동 검증
- [ ] Supabase 인증 + 가상키 발급 흐름 완성
- [ ] 의료 데이터셋 기반 정확도 벤치마크
- [ ] PIPA·의료법 매핑 PDF 자동 생성
- [ ] 토스페이먼츠 결제 통합
- [ ] Multi-tenant 격리 강화

## 🤝 기여하기

PR 환영합니다. 다만 응답이 느릴 수 있습니다.

### 우선순위 높은 기여
1. **PII 탐지 정확도 개선** — 새 패턴, 엣지 케이스
2. **테스트 추가** — 특히 false positive 케이스
3. **문서 개선** — 다른 LLM(Gemini, Mistral 등) 통합 가이드
4. **버그 리포트** — 재현 가능한 케이스와 함께

### 코드 스타일
- TypeScript: Prettier + ESLint 기본 설정
- Python: ruff + 100자 한도
- Rust: rustfmt 기본
- 모든 커밋 메시지는 한국어/영어 둘 다 OK

### PR 가이드라인
1. 이슈 먼저 만들어서 논의 (큰 변경)
2. 테스트 추가
3. CHANGELOG.md 업데이트
4. PR 설명에 어떤 케이스 검증했는지 명시

## 📚 추가 문서

- [SETUP.md](./SETUP.md) — 전체 시스템 셋업 상세 가이드
- [ARCHITECTURE.md](./ARCHITECTURE.md) — 시스템 아키텍처 설명
- [SECURITY.md](./SECURITY.md) — 보안 모델 + 위협 모델
- [FILE_INDEX.md](./FILE_INDEX.md) — 파일별 역할 상세 정리
- [CHANGELOG.md](./CHANGELOG.md) — 버전 이력

## 🙏 영감을 준 프로젝트

- [Lakera Guard](https://lakera.ai) — LLM 보안 게이트웨이 (Check Point 인수)
- [Microsoft Presidio](https://github.com/microsoft/presidio) — 오픈소스 PII 탐지
- [LangFuse](https://langfuse.com) — LLM 관측성
- [Helicone](https://helicone.ai) — LLM 프록시

## 📜 라이선스

MIT License — 자세한 내용은 [LICENSE](./LICENSE) 참조.

```
Copyright (c) 2026 [seraparkdev]

본 소프트웨어는 "있는 그대로" 제공되며,
명시적이든 묵시적이든 어떠한 보증도 하지 않습니다.
```

## 🔗 관련 자료

### 한국 법규
- [개인정보 보호법(PIPA)](https://www.law.go.kr/법령/개인정보보호법)
- [의료법](https://www.law.go.kr/법령/의료법)
- [금융보안원 LLM 가이드라인](https://www.fsec.or.kr/)
- [한국 AI 기본법 (2026 시행)](https://www.korea.kr/news/policyNewsView.do?newsId=148926225)

### 한국어 NLP 자료
- [모두의 말뭉치 (국립국어원)](https://corpus.korean.go.kr)
- [AI Hub 데이터셋](https://aihub.or.kr)
- [Pretendard 폰트](https://github.com/orioncactus/pretendard)
- [KoELECTRA](https://github.com/monologg/KoELECTRA)

### 기술 스택 문서
- [Cloudflare Workers](https://developers.cloudflare.com/workers/)
- [Hono](https://hono.dev)
- [Fly.io](https://fly.io/docs/)
- [Next.js](https://nextjs.org)
- [Supabase](https://supabase.com)

---

**Star ⭐ 해주시면 감사하지만 안 해주셔도 괜찮습니다.**

**버그/질문은 [Issues](https://github.com/seraparkdev/krpii/issues)로.**

본 프로젝트가 도움이 되었다면, 동료 개발자에게 공유해주세요.
