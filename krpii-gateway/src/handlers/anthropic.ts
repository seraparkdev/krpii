/**
 * Anthropic 호환 핸들러 — POST /v1/messages
 *
 * OpenAI와 거의 동일한 패턴이지만:
 *   - 인증은 x-api-key 헤더
 *   - 요청 본문 구조: messages[].content (string 또는 content blocks)
 *   - 스트리밍 이벤트 형식 다름 (event: + data:)
 *   - anthropic-version 헤더 필수
 */

import { Hono } from 'hono';
import type { Env, PiiMatch, RequestContext } from '../types';
import { detectPii } from '../lib/detection';
import { mask, storeMappingEncrypted, loadMappingDecrypted, unmask } from '../lib/masking';
import { logAuditEvent } from '../lib/audit';
import { authMiddleware } from '../middleware/auth';

const ANTHROPIC_UPSTREAM = 'https://api.anthropic.com';

export const anthropicRouter = new Hono<{
  Bindings: Env;
  Variables: { ctx: RequestContext; realKey: string };
}>();

anthropicRouter.use('*', authMiddleware);

anthropicRouter.post('/messages', async (c) => {
  const ctx = c.get('ctx');
  const realKey = c.get('realKey');

  if (ctx.virtual_key.upstream !== 'anthropic') {
    return c.json(
      { error: { type: 'invalid_request_error', message: 'This API key is not for Anthropic' } },
      400,
    );
  }

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { error: { type: 'invalid_request_error', message: 'Invalid JSON' } },
      400,
    );
  }

  const isStream = body.stream === true;
  const model = typeof body.model === 'string' ? body.model : null;

  // ─── 1) 요청 PII 마스킹 ───
  const allMatches: PiiMatch[] = [];

  // system 필드 (string 또는 array of content blocks)
  if (typeof body.system === 'string') {
    const matches = await detectPii(body.system, ctx.virtual_key.detection_mode, c.env);
    if (matches.length > 0) {
      const blocked = await maybeBlock(c, ctx, model, matches, 'anthropic');
      if (blocked) return blocked;
      const r = mask(body.system, matches);
      body.system = r.text;
      allMatches.push(...matches);
      await storeMappingEncrypted(c.env, ctx.request_id, r.mapping);
    }
  } else if (Array.isArray(body.system)) {
    for (const block of body.system) {
      if (block?.type === 'text' && typeof block.text === 'string') {
        const matches = await detectPii(block.text, ctx.virtual_key.detection_mode, c.env);
        if (matches.length > 0) {
          const blocked = await maybeBlock(c, ctx, model, matches, 'anthropic');
          if (blocked) return blocked;
          const r = mask(block.text, matches);
          block.text = r.text;
          allMatches.push(...matches);
          await storeMappingEncrypted(c.env, ctx.request_id, r.mapping);
        }
      }
    }
  }

  // messages 배열
  if (Array.isArray(body.messages)) {
    for (const msg of body.messages) {
      if (typeof msg?.content === 'string') {
        const matches = await detectPii(msg.content, ctx.virtual_key.detection_mode, c.env);
        if (matches.length > 0) {
          const blocked = await maybeBlock(c, ctx, model, matches, 'anthropic');
          if (blocked) return blocked;
          const r = mask(msg.content, matches);
          msg.content = r.text;
          allMatches.push(...matches);
          await storeMappingEncrypted(c.env, ctx.request_id, r.mapping);
        }
      } else if (Array.isArray(msg?.content)) {
        for (const block of msg.content) {
          if (block?.type === 'text' && typeof block.text === 'string') {
            const matches = await detectPii(
              block.text,
              ctx.virtual_key.detection_mode,
              c.env,
            );
            if (matches.length > 0) {
              const blocked = await maybeBlock(c, ctx, model, matches, 'anthropic');
              if (blocked) return blocked;
              const r = mask(block.text, matches);
              block.text = r.text;
              allMatches.push(...matches);
              await storeMappingEncrypted(c.env, ctx.request_id, r.mapping);
            }
          }
        }
      }
    }
  }

  // ─── 2) PII 있고 스트림이면 다운그레이드 ───
  const hadPii = allMatches.length > 0;
  const downgradeStream = hadPii && isStream;
  if (downgradeStream) body.stream = false;

  // ─── 3) Anthropic 호출 ───
  const upstreamRes = await fetch(`${ANTHROPIC_UPSTREAM}/v1/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': realKey,
      'anthropic-version': c.req.header('anthropic-version') ?? '2023-06-01',
      ...(c.req.header('anthropic-beta')
        ? { 'anthropic-beta': c.req.header('anthropic-beta')! }
        : {}),
    },
    body: JSON.stringify(body),
  });

  if (!upstreamRes.ok) {
    const errBody = await upstreamRes.text();
    await logAuditEvent(c.env, ctx, {
      upstream: 'anthropic',
      model,
      matches: allMatches,
      status: upstreamRes.status,
    });
    return new Response(errBody, {
      status: upstreamRes.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!isStream || downgradeStream) {
    const json = await upstreamRes.json<any>();
    if (hadPii && Array.isArray(json.content)) {
      const mapping = await loadMappingDecrypted(c.env, ctx.request_id);
      if (mapping) {
        for (const block of json.content) {
          if (block?.type === 'text' && typeof block.text === 'string') {
            block.text = unmask(block.text, mapping);
          }
        }
      }
    }

    if (downgradeStream) {
      const sse = formatAnthropicSse(json);
      await logAuditEvent(c.env, ctx, {
        upstream: 'anthropic',
        model,
        matches: allMatches,
        tokens_in: json.usage?.input_tokens,
        tokens_out: json.usage?.output_tokens,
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
      upstream: 'anthropic',
      model,
      matches: allMatches,
      tokens_in: json.usage?.input_tokens,
      tokens_out: json.usage?.output_tokens,
      status: 200,
    });
    return c.json(json);
  }

  // 스트리밍 패스스루 (PII 없는 경우)
  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
});

async function maybeBlock(
  c: any,
  ctx: RequestContext,
  model: string | null,
  matches: PiiMatch[],
  upstream: 'openai' | 'anthropic',
): Promise<Response | null> {
  if (!ctx.virtual_key.block_on_pii) return null;
  await logAuditEvent(c.env, ctx, {
    upstream,
    model,
    matches,
    status: 403,
    blocked_reason: 'pii_detected_and_block_enabled',
  });
  return c.json(
    {
      error: {
        type: 'krpii_blocked',
        message: 'Request blocked: PII detected',
        pii_types: [...new Set(matches.map((m) => m.entity_type))],
      },
    },
    403,
  );
}

/** Anthropic 메시지 응답을 다운그레이드 시 SSE로 포맷 */
function formatAnthropicSse(json: any): string {
  // 실제 Anthropic 스트림은 message_start → content_block_start → content_block_delta → ...
  // 단순화: 단일 message_start + message_stop
  const lines: string[] = [];
  lines.push(`event: message_start`);
  lines.push(`data: ${JSON.stringify({ type: 'message_start', message: json })}\n`);
  lines.push(`event: message_stop`);
  lines.push(`data: ${JSON.stringify({ type: 'message_stop' })}\n`);
  return lines.join('\n');
}
