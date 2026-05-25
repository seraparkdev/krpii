# Security

## 🔒 보안 모델

본 프로젝트의 보안 아키텍처와 위협 모델 문서입니다.

### 데이터 흐름

```
[클라이언트] 
    ↓ TLS 1.3
[Cloudflare Workers (Korea POP)]
    ├─ 가상키 인증 (Bearer kp_xxx)
    ├─ 봉투 복호화 → 실제 LLM 키
    ├─ PII 탐지 (정규식 + 체크섬)
    ├─ 마스킹 (토큰 ${TYPE_NNN} 치환)
    ├─ 매핑 저장 → Cloudflare KV (봉투 암호화, TTL 1시간)
    ↓ TLS 1.3
[OpenAI / Anthropic / Gemini]
    ↓ TLS 1.3
[Gateway: 응답 받음]
    ├─ KV에서 매핑 조회 → 토큰 복원
    ├─ 감사 로그 → D1 (메타데이터만)
    ↓ TLS 1.3
[클라이언트]
```

### 저장되지 않는 것
- ❌ 프롬프트 원본 (메모리에서만 처리)
- ❌ PII 원본 값 (마스킹 후 매핑은 1시간 후 폐기)
- ❌ LLM 응답 본문 (감사 로그에 메타데이터만)

### 저장되는 것 (모두 암호화)
- ✅ 가상키 메타데이터 (KEYS_KV)
  - 실제 LLM 키는 봉투 암호화로 저장
- ✅ 토큰 매핑 (MAPPINGS_KV, TTL 1시간)
  - 봉투 암호화
- ✅ 감사 로그 (D1)
  - 시각, 가상키 ID, PII 타입+개수, 응답 코드, 지연 시간

### 봉투 암호화 (Envelope Encryption)

```
Master Key (KEK) ──────┐
  └─ Cloudflare Secret  │
                        ↓
                     [HKDF]
                        ↓
                Data Encryption Key (DEK)
                        ↓
                [AES-256-GCM]
                        ↓
              Encrypted PII Mapping
                        ↓
                  Cloudflare KV
```

- **KEK** (Master Key): Cloudflare Secrets에 저장. 회전 가능.
- **DEK**: 매 매핑마다 새로 생성. KEK로 암호화되어 함께 저장.
- **알고리즘**: AES-256-GCM (인증 암호화)

### 키 회전

KEK 회전 절차 (수동):

```bash
# 1. 새 마스터 키 생성
NEW_KEY=$(openssl rand -base64 32)

# 2. Gateway에 새 키 등록 (이중 키 운영)
npx wrangler secret put KRPII_MASTER_KEY_NEXT
# 입력: $NEW_KEY

# 3. 코드를 KRPII_MASTER_KEY_NEXT 우선 사용으로 수정 후 배포

# 4. TTL 1시간 대기 (기존 매핑 자동 만료)

# 5. 기존 키 삭제
npx wrangler secret delete KRPII_MASTER_KEY

# 6. KRPII_MASTER_KEY_NEXT → KRPII_MASTER_KEY 이름 변경
```

---

## ⚠️ 위협 모델

### 보호 대상
1. **개인정보**: 주민번호, 의료기록, 금융정보 등
2. **가상키**: 사용자가 발급받은 `kp_xxx` 키
3. **실제 LLM 키**: OpenAI/Anthropic/Gemini API 키
4. **마스터 키 (KEK)**: 봉투 암호화의 root key

### 위협 시나리오

#### T1: Gateway 코드에 악성 코드 삽입
- **공격**: 의존성 supply chain 공격
- **영향**: PII가 외부로 유출될 수 있음
- **대응**: `npm audit`, Dependabot, 의존성 최소화
- **잔여 위험**: 중간

#### T2: Cloudflare 자체 침해
- **공격**: Cloudflare 인프라 침해
- **영향**: KV/D1/Workers 데이터 노출
- **대응**: 봉투 암호화 (Cloudflare도 평문 못 봄)
- **잔여 위험**: 낮음 (Cloudflare SOC 2 Type II)

#### T3: 마스터 키 (KEK) 유출
- **공격**: 환경변수 노출, 코드 커밋 실수
- **영향**: 모든 KV 매핑 + 가상키의 실제 LLM 키 복호화 가능
- **대응**: 
  - `.env*` `.gitignore` 추가
  - Cloudflare Secrets만 사용 (코드에 절대 X)
  - 정기 키 회전
- **잔여 위험**: 중간 (실수 가능)

#### T4: 정규식 우회 (False Negative)
- **공격**: PII를 base64, 이모지 삽입, 한글 풀어쓰기 등으로 우회
- **영향**: PII가 마스킹 없이 LLM으로 전달
- **대응**: 
  - Stage 2 NER (LLM 기반 탐지)
  - Stage 3 LLM 폴백 (thorough 모드)
- **잔여 위험**: 높음 (의도적 우회는 막기 어려움)

#### T5: SSRF / 가상키 도용
- **공격**: 가상키 노출 시 도용
- **영향**: 도용자가 사용자 비용으로 LLM 호출
- **대응**:
  - Rate limit (per 가상키)
  - 일일 비용 한도
  - IP allowlist (Enterprise 옵션)
- **잔여 위험**: 중간

#### T6: 감사 로그 변조
- **공격**: D1 직접 접근으로 로그 삭제
- **영향**: 사고 시 증빙 불가
- **대응**: Cloudflare Audit Logs (Cloudflare 측 로그)
- **잔여 위험**: 낮음

### 보호 안 되는 것 (Out of Scope)
- LLM 자체의 학습 데이터 사용 (OpenAI 등의 정책에 의존)
- LLM 응답의 부정확성/편향
- 클라이언트 단에서 PII가 로컬 저장되는 경우
- 사용자의 부주의한 가상키 공유
- 의도적 데이터 우회 (모든 우회를 막는 것은 불가능)

---

## 🐛 취약점 보고

**보안 취약점을 발견하셨다면, 공개 이슈로 등록하지 말아주세요.**

### 보고 절차

1. GitHub Security Advisories를 통해 비공개 보고
   - 또는 메인테이너에게 비공개 연락

2. 다음 정보 포함:
   - 영향 범위 (확정/추정)
   - 재현 방법 (가능하다면)
   - 제안 패치 (있다면)
   - 보고자 정보 (선택)

3. 응답 시간
   - 최초 확인: 7일 이내 (best-effort)
   - 패치 또는 mitigation: 30일 이내 (위험도에 따라)
   - 공개 disclosure: 패치 후 협의

### 책임 있는 공개

본 프로젝트는 책임 있는 공개(coordinated disclosure)를 권장합니다:
- 패치 전 공개는 사용자를 위험에 빠뜨립니다
- 충분한 시간 (보통 30~90일) 후 공개
- 공개 시 보고자 credit (선택)

### Bug Bounty
**제공하지 않습니다.** 개인 프로젝트의 한계입니다.

다만 책임 있는 공개에 대한 감사 표시로:
- README의 Security Researchers 섹션에 이름 등재 (선택)
- 향후 이 프로젝트가 상용화될 경우 우선 통보

---

## 📋 보안 체크리스트 (사용자용)

본 프로젝트를 본인 환경에 배포할 때:

### 배포 전
- [ ] 마스터 키는 Cloudflare Secrets로만 등록 (코드/Git에 절대 X)
- [ ] `.env.local` 등 환경 파일이 `.gitignore`에 포함
- [ ] `wrangler.toml`의 KV/D1 ID가 본인 계정의 것
- [ ] 의존성 `npm audit` 실행해서 critical 없음 확인

### 운영 중
- [ ] Cloudflare Audit Logs 정기 검토
- [ ] D1 감사 로그 정기 백업
- [ ] 마스터 키 6개월~1년 단위 회전
- [ ] 비활성 가상키 정기 폐기
- [ ] 의존성 정기 업데이트 (월 1회)

### 사고 대응
- [ ] 키 유출 의심 시 즉시 회전
- [ ] 비정상 트래픽 패턴 (rate limit 알림)
- [ ] D1 무결성 정기 점검
- [ ] 사고 발생 시 30일 내 영향 사용자 통보 (PIPA 제34조)

---

## 🔗 참고 자료

- [PIPA 안전조치 의무 (제29조)](https://www.law.go.kr/법령/개인정보보호법/제29조)
- [OWASP Top 10 for LLM Applications](https://owasp.org/www-project-top-10-for-large-language-model-applications/)
- [Cloudflare Security](https://www.cloudflare.com/trust-hub/)
- [Envelope Encryption Best Practices (AWS KMS)](https://docs.aws.amazon.com/kms/latest/developerguide/concepts.html#enveloping)

---

본 문서는 살아있는 문서입니다. 부족한 부분이 있다면 [PR](./CONTRIBUTING.md)로 개선해주세요.
