# SETUP — 전체 시스템 셋업 가이드

KrPII Gateway 전체 시스템 구축 방법. 단계별로 진행하세요.

> 💡 **최소 구성**으로 시작하고, 필요할 때 확장하는 것을 권장합니다.

## 📋 구성 옵션

### 옵션 1: 데모만 (10분)
- ✅ krpii-gateway (Cloudflare Workers)
- ✅ Cloudflare 무료 계정
- ❌ 그 외 모든 것

**용도**: PII 마스킹 작동 시연

### 옵션 2: 실제 LLM 호출 (1시간)
- 옵션 1 +
- ✅ OpenAI 또는 Anthropic 또는 Gemini 키
- ✅ Cloudflare KV에 가상키 등록

**용도**: 진짜 end-to-end 작동 확인

### 옵션 3: 풀스택 (반나절)
- 옵션 2 +
- ✅ Supabase (가상키 발급 UI)
- ✅ Next.js 대시보드 배포
- ✅ Fly.io NER 서버 (인명/주소 마스킹 필요시)

**용도**: 진짜 서비스 운영

---

## 🚀 옵션 1: 데모만

### 필요한 것
- Node.js 18+ ([nvm 권장](https://github.com/nvm-sh/nvm))
- [Cloudflare 무료 계정](https://dash.cloudflare.com/sign-up)
- 터미널 (Mac/Linux/WSL2)

### 단계

```bash
# 1. 클론
git clone https://github.com/seraparkdev/krpii.git
cd krpii/krpii-gateway

# 2. Node 의존성 설치
npm install

# 3. Cloudflare 로그인
npx wrangler login
# 브라우저가 자동으로 열림. "Allow Wrangler" 클릭.
# WSL2에서 브라우저 안 열리면 출력된 URL을 윈도우 브라우저에 복붙.

# 4. KV namespace 2개 생성
npx wrangler kv namespace create "KEYS_KV"
# 출력 예:
# [[kv_namespaces]]
# binding = "KEYS_KV"
# id = "abc123..."  ← 메모

npx wrangler kv namespace create "MAPPINGS_KV"
# id = "def456..." ← 메모

# 5. D1 데이터베이스 생성
npx wrangler d1 create krpii-audit
# database_id = "xxx-yyy-zzz" ← 메모
```

### wrangler.toml 수정

`krpii-gateway/wrangler.toml`을 열어 3개 ID 채우기:

```toml
[[kv_namespaces]]
binding = "KEYS_KV"
id = "abc123..."        # ← Step 4의 첫 번째 출력

[[kv_namespaces]]
binding = "MAPPINGS_KV"
id = "def456..."        # ← Step 4의 두 번째 출력

[[d1_databases]]
binding = "AUDIT_DB"
database_name = "krpii-audit"
database_id = "xxx-yyy-zzz"  # ← Step 5의 출력
```

### D1 스키마 적용

```bash
npx wrangler d1 execute krpii-audit --remote --file=./schema.sql
# 묻는 거 있으면 y
```

### Secrets 등록

```bash
# 봉투 암호화 마스터 키 (32바이트 랜덤)
openssl rand -base64 32
# 출력을 복사

npx wrangler secret put KRPII_MASTER_KEY
# 프롬프트 뜨면 위 값 붙여넣기 + Enter

# NER 키 (옵션 1에선 사용 X, placeholder 등록)
npx wrangler secret put NER_API_KEY
# 입력: placeholder-not-using-ner
```

### 배포

```bash
npx wrangler deploy
```

성공 출력:
```
Total Upload: ~50 KiB / gzip: ~15 KiB
Uploaded krpii-gateway (xx sec)
Published krpii-gateway (xx sec)
  https://krpii-gateway.YOUR-NAME.workers.dev
```

### 테스트

```bash
curl -X POST https://krpii-gateway.seraparkdev.workers.dev/demo/detect \
  -H "Content-Type: application/json" \
  -H "X-Demo-Key: krpii-demo-2026" \
  -d '{"text":"환자 800101-1234567님이 010-1234-5678로 연락 주셨고 사업자번호 220-81-83676"}'
```

기대 응답:
```json
{
  "masked_text": "환자 ${RRN_001}님이 ${PHONE_MOBILE_001}로 연락 주셨고 사업자번호 ${BRN_001}",
  "detected_pii": [
    {"type": "RRN", "count": 1, "checksum_valid": false},
    {"type": "BRN", "count": 1, "checksum_valid": true},
    {"type": "PHONE_MOBILE", "count": 1}
  ],
  "total_pii_count": 3,
  "stage1_ms": 0
}
```

✅ **옵션 1 완료**. PII 마스킹 데모 작동.

---

## 🔑 옵션 2: 실제 LLM 호출

옵션 1 완료 후 진행.

### 필요한 것 추가
- 다음 중 하나의 LLM API 키:
  - [OpenAI](https://platform.openai.com/api-keys) (유료, $5 충전 권장)
  - [Anthropic](https://console.anthropic.com) (유료)
  - [Google AI Studio (Gemini)](https://aistudio.google.com/apikey) **무료, 추천**

### Gemini 키로 시작 (무료)

```bash
# 1. https://aistudio.google.com/apikey 접속
# 2. "Create API key" 클릭
# 3. AIza... 로 시작하는 키 복사
```

### 가상 키를 KV에 직접 등록

```bash
# 가상키 JSON 만들기 (Gemini용)
cat > /tmp/test-key.json << 'EOF'
{
  "id": "kp_test_001",
  "user_id": "test-user",
  "name": "테스트 키 (Gemini)",
  "upstream": "openai",
  "upstream_base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
  "real_key_encrypted": "PUT_YOUR_GEMINI_KEY_HERE",
  "detection_mode": "balanced",
  "block_on_pii": false,
  "status": "active"
}
EOF

# Gemini 키로 변경
nano /tmp/test-key.json
# real_key_encrypted 값을 AIza... 로 시작하는 키로 교체

# KV에 등록
npx wrangler kv key put --binding=KEYS_KV \
  "vkey:kp_test_001" \
  "$(cat /tmp/test-key.json)" \
  --remote
```

### 테스트

```bash
curl https://krpii-gateway.seraparkdev.workers.dev/v1/chat/completions \
  -H "Authorization: Bearer kp_test_001" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-2.5-flash",
    "messages": [
      {"role": "user", "content": "환자 800101-1234567님 진단 분석"}
    ]
  }'
```

> ⚠️ **현재 코드는 이 경로가 미완성**일 수 있습니다. PR 환영.

---

## 🎨 옵션 3: 풀스택

### Supabase 셋업

1. [supabase.com](https://supabase.com) 가입
2. 새 프로젝트 (Seoul 리전 선택)
3. SQL Editor에서 `krpii-dashboard/supabase/schema.sql` 실행
4. Project Settings → API에서 URL/anon key 복사

### Dashboard 배포

```bash
cd krpii-dashboard

cp .env.example .env.local
# 채우기:
# NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
# NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...

npm install
npm run build

# Vercel 배포
npm i -g vercel
vercel --prod
```

### NER 서버 배포 (옵션)

```bash
cd krpii-ner

# Docker 필요 (Windows는 Docker Desktop)
# Fly.io CLI 설치
curl -L https://fly.io/install.sh | sh

fly auth login
fly launch --no-deploy
fly secrets set NER_API_KEY=$(openssl rand -hex 32)
fly deploy   # 첫 빌드 ~20분 (모델 다운로드)
```

### Gateway에 NER 연결

```bash
cd krpii-gateway

# NER 서버 URL 환경변수 추가
npx wrangler secret put NER_SERVICE_URL
# 입력: https://krpii-ner.fly.dev

# NER API 키 (Fly.io에서 설정한 값)
npx wrangler secret put NER_API_KEY
# 입력: [Fly.io에 설정한 값]

# 재배포
npx wrangler deploy
```

---

## 🐛 트러블슈팅

### "Cannot find module './types'"
파일 위치 확인:
```bash
ls krpii-gateway/src/
# index.ts가 여기 있어야 함 (handlers/ 안 X)
```

### "Expected 0 type arguments, but got 1"
TypeScript 버전 문제. `krpii-gateway/src/handlers/openai.ts` 의 typed handler 부분을 확인하고 generic 제거.

### wrangler.toml의 ID가 placeholder 그대로
배포는 되지만 KV/D1 접근 시 에러. `cat wrangler.toml`로 확인 후 진짜 ID로 교체.

### npm install이 너무 오래 걸림
WSL2 + Windows filesystem 조합이면 느림. `~/krpii` (WSL 홈)에서 작업하는지 확인.

### Cloudflare 무료 한도 초과
- Workers: 일 10만 요청
- KV: 1000 GB-월 저장
- D1: 5 GB 저장
- 초과 시 자동 차단, 다음 날 reset

### NER 서버 OOM (Out of Memory)
Fly.io 머신을 512MB로 업그레이드:
```toml
[[vm]]
memory = "512mb"
```

### Supabase 가입자 0명
처음엔 정상. Magic Link 이메일이 spam 폴더 가는 경우 있음.

---

## 🆘 도움 받기

이 가이드로 막히면:

1. [GitHub Issues](https://github.com/seraparkdev/krpii/issues) 검색
2. 비슷한 이슈 있으면 댓글 추가
3. 없으면 새 이슈 (에러 메시지 + 환경 정보 포함)

응답 시간은 best-effort입니다.
