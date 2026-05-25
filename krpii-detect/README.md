# krpii-detect

한국 PII(개인식별정보) 탐지 및 마스킹 라이브러리. Rust로 작성, Cloudflare Workers(WASM)에서 동작.

## 지원하는 PII 타입

| 타입 | 체크섬 | 컨텍스트 키워드 |
|---|---|---|
| 주민등록번호 (RRN) | ✅ (2020.10 이전만 유효) | ✅ |
| 외국인등록번호 (ARN) | ✅ | ✅ |
| 사업자등록번호 (BRN) | ✅ | ✅ |
| 법인등록번호 (CRN) | ✅ | ✅ |
| 운전면허번호 | ❌ (컨텍스트 필수) | ✅ |
| 여권번호 | ❌ | ✅ |
| 신용카드 (Luhn) | ✅ | - |
| 휴대전화 | ❌ | - |
| 일반전화 | ❌ | - |
| 이메일 | ❌ | - |
| IPv4 | ❌ | - |
| 은행 계좌 | ❌ (컨텍스트 필수) | ✅ |
| 건강보험증 | ❌ (컨텍스트 필수) | ✅ |

## ⚠️ 중요: 2020년 10월 이후 RRN

2020년 10월부터 한국 주민등록번호 발급 체계가 변경되어, 새로 발급/변경된 번호는
**기존 체크섬 알고리즘이 통과하지 않음**. 

따라서 이 라이브러리는 기본 옵션 `include_checksum_failed = true`를 사용해
체크섬 실패 케이스도 PII로 보고함 (fail-safe). 데이터 유출 방지가 검증 통과보다 우선.

## 사용 예

```rust
use krpii_detect::{mask, unmask};

let text = "환자: 홍길동, 010-1234-5678, hong@hospital.kr, 주민번호 800101-1234567";
let result = mask(text);

println!("마스킹: {}", result.text);
// 마스킹: 환자: 홍길동, ${PHONE_MOBILE_001}, ${EMAIL_001}, 주민번호 ${RRN_001}

println!("매핑: {:?}", result.mapping);
// 매핑: {"${PHONE_MOBILE_001}": "010-1234-5678", ...}

// LLM 응답에서 토큰이 살아 돌아왔다면 복원
let restored = unmask(&llm_response, &result.mapping);
```

## 빌드

### 일반 Rust
```bash
cargo build --release
cargo test
```

### Cloudflare Workers (WASM)
```bash
cargo install wasm-pack
wasm-pack build --target web --features wasm
# pkg/krpii_detect.js, pkg/krpii_detect_bg.wasm 생성
```

### Worker에서 사용
```javascript
import init, { mask_text, unmask_text } from './pkg/krpii_detect.js';

await init();

const result = JSON.parse(mask_text("주민번호 800101-1234567"));
// → { text: "주민번호 ${RRN_001}", mapping: {...}, audit_entries: [...] }
```

## 아키텍처

```
입력 텍스트
   ↓
[정규식 매칭] (각 PII 패턴별)
   ↓
[체크섬 검증] (RRN, ARN, BRN, CRN, Luhn)
   ↓
[컨텍스트 키워드 확인] (주변 ±30자)
   ↓
[중복 영역 해소] (우선순위 기반)
   ↓
[마스킹 + 매핑 생성]
   ↓
출력: 마스킹된 텍스트 + 매핑 + 감사 로그
```

## 성능 (예상)

- 단일 패턴: ~1-5μs / 1KB 텍스트
- 전체 파이프라인: ~50-200μs / 1KB 텍스트 (15개 패턴)
- WASM 콜드 스타트: ~10-30ms (Cloudflare Workers)

## 라이선스

MIT
