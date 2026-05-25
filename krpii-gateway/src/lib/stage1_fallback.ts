/**
 * Stage 1 폴백 — WASM 빌드 통합 전 임시 TypeScript 구현.
 * Rust 라이브러리(krpii-detect)가 빌드되면 wasm-pack 출력으로 교체.
 *
 * 알고리즘은 Rust 버전과 1:1 동일.
 */

import type { PiiMatch } from '../types';

// ───── 정규식 ─────
const RRN_PATTERN = /(?:^|[^0-9])(\d{6}[-\s]?[1-8]\d{6})(?:[^0-9]|$)/g;
const ARN_PATTERN = /(?:^|[^0-9])(\d{6}[-\s]?[5-8]\d{6})(?:[^0-9]|$)/g;
const BRN_PATTERN = /(?:^|[^0-9])(\d{3}[-\s]?\d{2}[-\s]?\d{5})(?:[^0-9]|$)/g;
const PHONE_MOBILE_PATTERN =
  /(?:^|[^0-9])(01[016789][-\s.]?\d{3,4}[-\s.]?\d{4})(?:[^0-9]|$)/g;
const PHONE_LANDLINE_PATTERN =
  /(?:^|[^0-9])(0(?:2|3[1-3]|4[1-4]|5[1-5]|6[1-4])[-\s.]?\d{3,4}[-\s.]?\d{4})(?:[^0-9]|$)/g;
const EMAIL_PATTERN = /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;
const CARD_PATTERN = /(?:^|[^0-9])(\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{1,7})(?:[^0-9]|$)/g;
const IPV4_PATTERN =
  /\b((?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?))\b/g;
const PASSPORT_PATTERN = /\b([MSRODG]\d{8})\b/g;

// ───── 체크섬 ─────
function digitsOnly(s: string): number[] {
  return Array.from(s).filter((c) => /\d/.test(c)).map(Number);
}

function validateRrn(rrn: string): boolean | null {
  const d = digitsOnly(rrn);
  if (d.length !== 13) return null;
  if (d[6] < 1 || d[6] > 8) return null;
  const mm = d[2] * 10 + d[3];
  const dd = d[4] * 10 + d[5];
  if (mm < 1 || mm > 12) return null;
  if (dd === 0 || dd > 31) return null;
  if ([4, 6, 9, 11].includes(mm) && dd > 30) return null;
  if (mm === 2 && dd > 29) return null;
  const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  const sum = d.slice(0, 12).reduce((acc, x, i) => acc + x * w[i], 0);
  return (11 - (sum % 11)) % 10 === d[12];
}

function validateBrn(brn: string): boolean | null {
  const d = digitsOnly(brn);
  if (d.length !== 10) return null;
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = d.slice(0, 9).reduce((acc, x, i) => acc + x * w[i], 0);
  sum += Math.floor((d[8] * 5) / 10);
  return (10 - (sum % 10)) % 10 === d[9];
}

function validateLuhn(card: string): boolean | null {
  const d = digitsOnly(card);
  if (d.length < 13 || d.length > 19) return null;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    const idx = d.length - 1 - i;
    let n = d[idx];
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

// ───── 컨텍스트 키워드 ─────
function hasContext(text: string, pos: number, kws: string[]): boolean {
  const start = Math.max(0, pos - 30);
  const end = Math.min(text.length, pos + 30);
  const window = text.slice(start, end);
  return kws.some((k) => window.includes(k));
}

const RRN_KWS = ['주민번호', '주민등록번호', '주민등록', 'RRN'];
const BRN_KWS = ['사업자번호', '사업자등록번호', '사업자', 'BRN'];

// ───── 메인 ─────
export function detectStage1Fallback(text: string): PiiMatch[] {
  const out: PiiMatch[] = [];

  // RRN
  for (const m of text.matchAll(RRN_PATTERN)) {
    if (!m[1] || m.index === undefined) continue;
    const offset = m[0].indexOf(m[1]);
    const start = m.index + offset;
    const valid = validateRrn(m[1]);
    if (valid === null) continue;
    const ctx = hasContext(text, start, RRN_KWS);
    const confidence = ctx ? 0.99 : valid ? 0.95 : 0.75;
    out.push({
      entity_type: 'RRN',
      start,
      end: start + m[1].length,
      matched_text: m[1],
      confidence,
      source: 'regex',
    });
  }

  // BRN (체크섬 강제)
  for (const m of text.matchAll(BRN_PATTERN)) {
    if (!m[1] || m.index === undefined) continue;
    const offset = m[0].indexOf(m[1]);
    const start = m.index + offset;
    if (validateBrn(m[1]) !== true) continue;
    const ctx = hasContext(text, start, BRN_KWS);
    out.push({
      entity_type: 'BRN',
      start,
      end: start + m[1].length,
      matched_text: m[1],
      confidence: ctx ? 0.99 : 0.95,
      source: 'regex',
    });
  }

  // 신용카드 (Luhn 강제)
  for (const m of text.matchAll(CARD_PATTERN)) {
    if (!m[1] || m.index === undefined) continue;
    if (validateLuhn(m[1]) !== true) continue;
    const offset = m[0].indexOf(m[1]);
    const start = m.index + offset;
    out.push({
      entity_type: 'CREDIT_CARD',
      start,
      end: start + m[1].length,
      matched_text: m[1],
      confidence: 0.95,
      source: 'regex',
    });
  }

  // 휴대폰 / 일반전화 / 이메일 / IPv4 / 여권 (체크섬 없음)
  for (const [pattern, type] of [
    [PHONE_MOBILE_PATTERN, 'PHONE_MOBILE'],
    [PHONE_LANDLINE_PATTERN, 'PHONE_LANDLINE'],
    [EMAIL_PATTERN, 'EMAIL'],
    [IPV4_PATTERN, 'IPV4'],
    [PASSPORT_PATTERN, 'PASSPORT'],
  ] as const) {
    for (const m of text.matchAll(pattern)) {
      if (!m[1] || m.index === undefined) continue;
      const offset = m[0].indexOf(m[1]);
      const start = m.index + offset;
      out.push({
        entity_type: type,
        start,
        end: start + m[1].length,
        matched_text: m[1],
        confidence: 0.7,
        source: 'regex',
      });
    }
  }

  return out;
}
