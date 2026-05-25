/**
 * PII 마스킹 / 언마스킹 + 토큰 매핑 저장.
 *
 * 토큰 형식: ${ENTITY_TYPE_NNN}
 *   예) ${RRN_001}, ${EMAIL_002}
 *
 * 매핑 저장:
 *   - MAPPINGS_KV에 봉투 암호화로 저장 (TTL 1시간)
 *   - 키: mapping:{request_id}
 *   - 값: 암호화된 JSON {token: original}
 */

import type { Env, MaskResult, PiiMatch } from '../types';
import { decryptEnvelope, encryptEnvelope } from './crypto';

/** PII 매치를 토큰으로 치환. 같은 원본은 같은 토큰 받음 */
export function mask(text: string, matches: PiiMatch[]): MaskResult {
  if (matches.length === 0) {
    return { text, mapping: {}, matches };
  }

  // 끝에서부터 치환 — 인덱스 안 깨지게
  const sorted = [...matches].sort((a, b) => b.start - a.start);

  const valueToToken = new Map<string, string>(); // `${type}|${value}` → token
  const mapping: Record<string, string> = {};
  const counters = new Map<string, number>();

  let out = text;
  for (const m of sorted) {
    const key = `${m.entity_type}|${m.matched_text}`;
    let token = valueToToken.get(key);
    if (!token) {
      const n = (counters.get(m.entity_type) ?? 0) + 1;
      counters.set(m.entity_type, n);
      token = `\${${m.entity_type}_${String(n).padStart(3, '0')}}`;
      valueToToken.set(key, token);
      mapping[token] = m.matched_text;
    }
    out = out.slice(0, m.start) + token + out.slice(m.end);
  }

  return { text: out, mapping, matches };
}

/** 토큰을 원본으로 복원. LLM 응답이 토큰을 보존했을 때 사용. */
export function unmask(text: string, mapping: Record<string, string>): string {
  if (Object.keys(mapping).length === 0) return text;
  // 긴 토큰부터 — `${RRN_001}` 이 `${RRN_0010}` 안에 부분매치되는 거 방지
  const tokens = Object.keys(mapping).sort((a, b) => b.length - a.length);
  let out = text;
  for (const t of tokens) {
    // 정규식 이스케이프
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'g'), mapping[t]);
  }
  return out;
}

/**
 * 매핑을 KV에 암호화 저장.
 * - TTL 3600초 (1시간) — 토큰 복원은 응답 직후 1회만 필요
 * - 값은 봉투 암호화: master key로 데이터 키 암호화, 데이터 키로 매핑 암호화
 */
export async function storeMappingEncrypted(
  env: Env,
  requestId: string,
  mapping: Record<string, string>,
): Promise<void> {
  if (Object.keys(mapping).length === 0) return;
  const json = JSON.stringify(mapping);
  const ciphertext = await encryptEnvelope(json, env.KRPII_MASTER_KEY);
  await env.MAPPINGS_KV.put(`mapping:${requestId}`, ciphertext, {
    expirationTtl: 3600,
  });
}

/** KV에서 매핑을 복호화해서 가져옴 */
export async function loadMappingDecrypted(
  env: Env,
  requestId: string,
): Promise<Record<string, string> | null> {
  const ciphertext = await env.MAPPINGS_KV.get(`mapping:${requestId}`);
  if (!ciphertext) return null;
  const plaintext = await decryptEnvelope(ciphertext, env.KRPII_MASTER_KEY);
  return JSON.parse(plaintext);
}
