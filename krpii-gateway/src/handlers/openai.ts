/**
 * OpenAI 호환 핸들러 — POST /v1/chat/completions
 *
 * 흐름:
 *   1) 요청 본문 파싱 (messages 배열)
 *   2) 각 메시지 content에서 PII 탐지 → 마스킹
 *   3) block_on_pii=true 면 차단, 아니면 마스킹된 본문으로 OpenAI 호출
 *   4) 응답:
 *      - 비스트리밍: JSON 받아서 unmask → 클라에 반환
 *      - 스트리밍: PII 있으면 비스트리밍으로 강등 (안전 우선) 또는 토큰 그대로 패스
 *   5) 감사 로그 기록
 */

import { Hono } from 'hono';
import type { Env, PiiMatch, RequestContext } from '../types';
import { detectPii } from '../lib/detection';
import { mask, storeMappingEncrypted, unmask } from '../lib/masking';
import { logAuditEvent } from '../lib/audit';
import { authMiddleware } from '../middleware/auth';

const OPENAI_UPSTREAM = 'https://api.openai.com';

export const openaiRouter = new Hono<{
  Bindings: Env;
  Variables: { ctx: RequestContext; realKey: string };
}>();

openaiRouter.use('*', authMiddleware);

/**
 * /v1/chat/completions 프록시
 */
openaiRouter.post('/chat/completions', async (c) => {
  const ctx = c.get('ctx');
  const realKey = c.get('realKey');

  if (ctx.virtual_key.upstream !== 'openai') {
    return c.json(
      { error: { message: 'This API key is not for OpenAI', type: 'invalid_request_error' } },
      400,
    );
  }

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { error: { message: 'Invalid JSON', type: 'invalid_request_error' } },
      400,
    );
  }

  const isStream = body.stream === true;
  const model = typeof body.model === 'string' ? body.model : null;

  // ─── 1) 요청 PII 마스킹 ───
  const allMatches: PiiMatch[] = [];
  if (Array.isArray(body.messages)) {
    for (const msg of body.messages) {
      const content = msg?.content;
      // 단순 문자열 content
      if (typeof content === 'string' && content.length > 0) {
        const matches = await detectPii(
          content,
          ctx.virtual_key.detection_mode,
          c.env,
        );
        if (matches.length > 0) {
          if (ctx.virtual_key.block_on_pii) {
            await logAuditEvent(c.env, ctx, {
              upstream: 'openai',
              model,
              matches,
              status: 403,
              blocked_reason: 'pii_detected_and_block_enabled',
            });
            return c.json(
              {
                error: {
                  message: 'Request blocked: PII detected',
                  type: 'krpii_blocked',
                  pii_types: [...new Set(matches.map((m) => m.entity_type))],
                },
              },
              403,
            );
          }
          const result = mask(content, matches);
          msg.content = result.text;
          allMatches.push(...matches);
          // 매핑 저장 (응답에서 unmask용)
          await storeMappingEncrypted(c.env, ctx.request_id, result.mapping);
        }
      }
      // multimodal content 배열 (text parts만 처리)
      else if (Array.isArray(content)) {
        for (const part of content) {
          if (part?.type === 'text' && typeof part.text === 'string') {
            const matches = await detectPii(
              part.text,
              ctx.virtual_key.detection_mode,
              c.env,
            );
            if (matches.length > 0) {
              if (ctx.virtual_key.block_on_pii) {
                await logAuditEvent(c.env, ctx, {
                  upstream: 'openai',
                  model,
                  matches,
                  status: 403,
                  blocked_reason: 'pii_detected_and_block_enabled',
                });
                return c.json(
                  { error: { message: 'Request blocked: PII detected', type: 'krpii_blocked' } },
                  403,
                );
              }
              const result = mask(part.text, matches);
              part.text = result.text;
              allMatches.push(...matches);
              await storeMappingEncrypted(c.env, ctx.request_id, result.mapping);
            }
          }
        }
      }
    }
  }

  // ─── 2) PII가 있고 스트리밍이면 비스트리밍으로 강등 ───
  // (스트리밍 중 토큰 경계에서 ${RRN_001} 같은 토큰이 잘리면 unmask 실패 위험)
  const hadPii = allMatches.length > 0;
  const downgradeStream = hadPii && isStream;
  if (downgradeStream) {
    body.stream = false;
  }

  // ─── 3) OpenAI 호출 ───
  const upstreamRes = await fetch(`${OPENAI_UPSTREAM}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${realKey}`,
      // OpenAI organization/project 헤더 패스스루
      ...(c.req.header('openai-organization')
        ? { 'OpenAI-Organization': c.req.header('openai-organization')! }
        : {}),
      ...(c.req.header('openai-project')
        ? { 'OpenAI-Project': c.req.header('openai-project')! }
        : {}),
    },
    body: JSON.stringify(body),
  });

  // 에러 응답은 그대로 패스 + 감사 로그
  if (!upstreamRes.ok) {
    const errBody = await upstreamRes.text();
    await logAuditEvent(c.env, ctx, {
      upstream: 'openai',
      model,
      matches: allMatches,
      status: upstreamRes.status,
    });
    return new Response(errBody, {
      status: upstreamRes.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ─── 4-a) 비스트리밍 응답 ───
  if (!isStream || downgradeStream) {
    const json = await upstreamRes.json<any>();
    // unmask 응답 텍스트
    if (hadPii && Array.isArray(json.choices)) {
      const mapping = await getMappingForUnmask(c.env, ctx.request_id);
      if (mapping) {
        for (const choice of json.choices) {
          if (choice?.message?.content && typeof choice.message.content === 'string') {
            choice.message.content = unmask(choice.message.content, mapping);
          }
        }
      }
    }

    // 다운그레이드한 경우 클라이언트가 stream을 기대하므로 SSE로 단일 이벤트 전송
    if (downgradeStream) {
      const sse = formatOpenAiSse(json);
      await logAuditEvent(c.env, ctx, {
        upstream: 'openai',
        model,
        matches: allMatches,
        tokens_in: json.usage?.prompt_tokens,
        tokens_out: json.usage?.completion_tokens,
        status: 200,
      });
      return new Response(sse, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-KrPII-Downgraded': 'pii-detected',
        },
      });
    }

    await logAuditEvent(c.env, ctx, {
      upstream: 'openai',
      model,
      matches: allMatches,
      tokens_in: json.usage?.prompt_tokens,
      tokens_out: json.usage?.completion_tokens,
      status: 200,
    });
    return c.json(json);
  }

  // ─── 4-b) 스트리밍 응답 (PII 없는 경우만 도달) ───
  // 단순 패스스루 — Body를 그대로 전달
  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
  // 감사 로그는 별도 백그라운드로 추적해야 함 (스트림은 토큰 카운트 알 수 없음)
  // ctx.waitUntil 활용 가능 — TODO
});

/** OpenAI 응답 JSON을 단일 SSE 청크로 포맷 (스트림 다운그레이드용) */
function formatOpenAiSse(json: any): string {
  // 스트리밍 응답 형식: data: <chunk>\n\n... data: [DONE]\n\n
  // 비스트리밍 결과를 한 번에 보내려면 message.content를 delta로 변환
  if (!Array.isArray(json.choices)) {
    return `data: ${JSON.stringify(json)}\n\ndata: [DONE]\n\n`;
  }
  const chunk = {
    id: json.id,
    object: 'chat.completion.chunk',
    created: json.created,
    model: json.model,
    choices: json.choices.map((c: any) => ({
      index: c.index,
      delta: { role: 'assistant', content: c.message?.content ?? '' },
      finish_reason: c.finish_reason,
    })),
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`;
}

async function getMappingForUnmask(env: Env, requestId: string) {
  const { loadMappingDecrypted } = await import('../lib/masking');
  return loadMappingDecrypted(env, requestId);
}

/**
 * /v1/models — OpenAI 호환 (단순 패스스루)
 */
openaiRouter.get('/models', async (c) => {
  const realKey = c.get('realKey');
  const res = await fetch(`${OPENAI_UPSTREAM}/v1/models`, {
    headers: { Authorization: `Bearer ${realKey}` },
  });
  return new Response(res.body, {
    status: res.status,
    headers: { 'Content-Type': 'application/json' },
  });
});
