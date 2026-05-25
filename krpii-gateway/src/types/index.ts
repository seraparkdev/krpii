/**
 * KrPII Gateway 전역 타입 정의.
 */

export interface Env {
  // KV
  KEYS_KV: KVNamespace;         // 가상키→실제키 매핑, 토큰→원본 매핑
  MAPPINGS_KV: KVNamespace;     // 토큰↔PII 매핑 (TTL 1h)
  // D1
  AUDIT_DB: D1Database;
  // Rate limit
  RATE_LIMITER: RateLimit;
  // vars
  KRPII_VERSION: string;
  NER_SERVICE_URL: string;
  DEFAULT_DETECTION_MODE: 'fast' | 'balanced' | 'thorough';
  // secrets
  KRPII_MASTER_KEY: string;
  NER_API_KEY: string;
}

export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** Stage 1/2/3 통합 PII 매치 */
export interface PiiMatch {
  entity_type: string;
  start: number;
  end: number;
  matched_text: string;
  confidence: number;
  source: 'regex' | 'ner' | 'llm';
}

/** 마스킹 결과 */
export interface MaskResult {
  text: string;
  mapping: Record<string, string>;
  matches: PiiMatch[];
}

/** 가상키 정보 (KV에서 조회) */
export interface VirtualKey {
  id: string;
  user_id: string;
  upstream: 'openai' | 'anthropic';
  encrypted_real_key: string;   // 봉투 암호화된 진짜 키
  detection_mode: 'fast' | 'balanced' | 'thorough';
  block_on_pii: boolean;
  daily_budget_microcents: number | null;
  status: 'active' | 'suspended' | 'revoked';
}

/** 감사 이벤트 — PII 원본 절대 X */
export interface AuditEvent {
  id: string;
  user_id: string;
  virtual_key_id: string;
  request_id: string;
  ts: number;
  upstream: 'openai' | 'anthropic';
  model: string | null;
  pii_summary: PiiSummaryEntry[];
  tokens_in: number | null;
  tokens_out: number | null;
  cost_microcents: number | null;
  status: number;
  blocked_reason: string | null;
  latency_ms: number;
  region: string;
}

export interface PiiSummaryEntry {
  type: string;
  count: number;
  confidence_avg: number;
}

/** Hono 컨텍스트에 실어나르는 요청별 상태 */
export interface RequestContext {
  request_id: string;
  virtual_key: VirtualKey;
  start_ms: number;
}
