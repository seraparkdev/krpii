# Changelog

본 프로젝트의 모든 주요 변경사항은 이 파일에 기록됩니다.

형식은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/)를 따르며,
버전은 [Semantic Versioning](https://semver.org/lang/ko/)을 따릅니다.

## [Unreleased]

### 알려진 미완성 사항
- Gemini API 통합 미완료
- Rust WASM Gateway 임베드 미완료 (TypeScript 폴백 사용 중)
- NER 서버 + Gateway 연동 미검증
- Supabase 인증 흐름 미완료
- 의료 데이터셋 정확도 벤치마크 없음

## [0.1.0] - 2026-05-24

### Added

#### krpii-detect (Rust 라이브러리)
- 한국 PII 정규식 패턴 15종
- 체크섬 알고리즘 (RRN, ARN, BRN, CRN, Luhn)
- 2020.10 이후 RRN fail-safe 처리
- WASM 빌드 설정

#### krpii-gateway (Cloudflare Workers)
- Hono 기반 메인 프록시
- OpenAI 호환 핸들러 (`/v1/chat/completions`, `/v1/models`)
- Anthropic 호환 핸들러 (`/v1/messages`)
- 데모 엔드포인트 (`/demo/detect`)
- 가상키 인증 미들웨어
- 봉투 암호화 (AES-256-GCM)
- D1 감사 로그
- TypeScript 정규식 폴백 (WASM 통합 전)
- 단위 테스트 10/10 통과

#### krpii-ner (Fly.io NER 서버)
- FastAPI 기반
- KoELECTRA-small-v3-modu-ner 모델 통합
- 의료/금융 도메인 룰 11종 (환자ID, 처방, 진단코드 등)
- Modu NER → KrPII 라벨 매핑
- 청크 분할 (긴 텍스트 처리)
- 단위 테스트 13/13 통과

#### krpii-dashboard (Next.js UI)
- 5개 페이지: 개요, 가상키, 감사 로그, 요금, 설정
- 한국어 PII 라벨 (PiiBadge 컴포넌트)
- 디자인 시스템: Pretendard + Fraunces + JetBrains Mono
- Supabase 스키마 (RLS 포함)
- 정적 미리보기 (preview.html)

#### krpii-landing (HTML 랜딩)
- 단일 파일, 외부 JS 없음
- Before/After 코드 비교
- 동작 원리 SVG 다이어그램
- 비교표 (vs Lakera/AWS/Presidio)
- 컴플라이언스 매트릭스

### Tested
- ✅ Cloudflare Workers 실제 배포 작동
- ✅ `/demo/detect` 4종 PII 마스킹 (RRN/BRN/PHONE/EMAIL)
- ✅ BRN 체크섬 검증 (220-81-83676 실제 유효 사업자번호)
- ✅ Stage 1 처리 시간 < 1ms

### Not Tested
- ❌ 실제 LLM API 호출 (OpenAI/Anthropic/Gemini)
- ❌ 봉투 암호화/복호화 end-to-end
- ❌ 가상키 발급 흐름
- ❌ NER 서버 + Gateway 통합
- ❌ Supabase 인증
- ❌ 의료 데이터셋 정확도

---

## 기여자

이 프로젝트는 [seraparkdev]에 의해 시작되었습니다.

기여자 목록은 [GitHub Contributors](https://github.com/[your-username]/krpii/graphs/contributors) 페이지를 참조하세요.
