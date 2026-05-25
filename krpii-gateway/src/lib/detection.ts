/**
 * PII 탐지 파이프라인 — Stage 1 (Rust/WASM 정규식) + Stage 2 (NER) + Stage 3 (LLM 폴백)
 *
 * 모드별 동작:
 *   fast      : Stage 1만 (~5ms)
 *   balanced  : Stage 1 + Stage 2 (~100ms)
 *   thorough  : Stage 1 + Stage 2 + Stage 3 (~600ms)
 */

import type { Env, PiiMatch } from '../types';

// WASM 모듈은 빌드 시 번들. 임포트 경로는 wasm-pack 출력에 맞춤
// import { detect_text, mask_text } from '../../wasm/krpii_detect';

// MVP에서는 Stage 1을 TypeScript로 폴백 구현(WASM 통합 전).
// Rust 라이브러리가 빌드되면 import 한 줄로 교체.
import { detectStage1Fallback } from './stage1_fallback';

export type DetectionMode = 'fast' | 'balanced' | 'thorough';

export async function detectPii(
  text: string,
  mode: DetectionMode,
  env: Env,
): Promise<PiiMatch[]> {
  // Stage 1: 정규식 + 체크섬 (필수)
  const stage1 = detectStage1Fallback(text);

  if (mode === 'fast') {
    return stage1;
  }

  // Stage 2: 한국어 NER (이름, 주소, 기관)
  const stage2 = await detectStage2NER(text, env).catch((err) => {
    // NER 서비스 장애 시 stage1만 사용 — 절대 fail-open 하지 않음
    console.error('NER service failed, degrading to Stage 1:', err);
    return [] as PiiMatch[];
  });

  if (mode === 'balanced') {
    return mergeMatches([...stage1, ...stage2]);
  }

  // Stage 3: LLM 폴백 (컨텍스트 의존 PII)
  const stage3 = await detectStage3LLM(text, env).catch((err) => {
    console.error('LLM fallback failed:', err);
    return [] as PiiMatch[];
  });

  return mergeMatches([...stage1, ...stage2, ...stage3]);
}

/**
 * Stage 2: 외부 NER 서비스 호출 (Fly.io에 배포된 Python+spaCy/KoELECTRA).
 * 5초 타임아웃, 캐시 가능.
 */
async function detectStage2NER(text: string, env: Env): Promise<PiiMatch[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`${env.NER_SERVICE_URL}/detect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': env.NER_API_KEY,
      },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`NER ${res.status}`);
    const data = await res.json<{ matches: PiiMatch[] }>();
    return data.matches.map((m) => ({ ...m, source: 'ner' as const }));
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Stage 3: LLM 폴백 (GPT-5.4-nano 등 저가 모델로 컨텍스트 PII 추출).
 * thorough 모드에서만 호출.
 */
async function detectStage3LLM(_text: string, _env: Env): Promise<PiiMatch[]> {
  // MVP에서는 stub. 출시 후 점진 구현.
  // - OpenAI Responses API 호출
  // - JSON 응답 강제 (structured output)
  // - 위치 정보까지 LLM이 정확히 반환하기 어려움 → 텍스트만 받고 substring 매치
  return [];
}

/**
 * 중복 영역 해소 + 우선순위 기반 병합.
 * Stage 우선순위: regex > ner > llm (체크섬이 있는 stage1이 가장 신뢰).
 */
function mergeMatches(matches: PiiMatch[]): PiiMatch[] {
  if (matches.length < 2) return matches;

  // 시작 위치 + 신뢰도 내림차순 정렬
  const sorted = [...matches].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.confidence !== b.confidence) return b.confidence - a.confidence;
    return sourcePriority(a.source) - sourcePriority(b.source);
  });

  const kept: PiiMatch[] = [];
  for (const m of sorted) {
    const last = kept[kept.length - 1];
    if (last && m.start < last.end) {
      // 겹침 — 신뢰도 높은 게 이미 들어가있으면 스킵
      if (m.confidence > last.confidence) {
        kept[kept.length - 1] = m;
      }
    } else {
      kept.push(m);
    }
  }
  return kept;
}

function sourcePriority(s: 'regex' | 'ner' | 'llm'): number {
  return s === 'regex' ? 0 : s === 'ner' ? 1 : 2;
}
