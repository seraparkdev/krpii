/**
 * KrPII Gateway — Cloudflare Workers 메인 진입점.
 *
 * 라우팅:
 *   GET  /health             헬스 체크
 *   GET  /v1/version         버전 정보
 *   POST /v1/chat/completions   OpenAI 호환
 *   GET  /v1/models             OpenAI 호환
 *   POST /v1/messages           Anthropic 호환
 *
 * 클라이언트 사용 예 (한 줄만 변경):
 *
 *   // OpenAI Python SDK
 *   client = OpenAI(
 *     api_key="kp_xxx",
 *     base_url="https://api.krpii.io/v1"
 *   )
 *
 *   // Anthropic Python SDK
 *   client = Anthropic(
 *     api_key="kp_xxx",
 *     base_url="https://api.krpii.io"
 *   )
 */

// import { Hono } from 'hono';
// import { cors } from 'hono/cors';
// import { logger } from 'hono/logger';
// import type { Env } from './types';
// import { openaiRouter } from './handlers/openai';
// import { anthropicRouter } from './handlers/anthropic';

// const app = new Hono<{ Bindings: Env }>();

// app.use('*', logger());
// app.use(
//   '*',
//   cors({
//     origin: '*',
//     allowMethods: ['GET', 'POST', 'OPTIONS'],
//     allowHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'anthropic-version', 'anthropic-beta', 'OpenAI-Organization', 'OpenAI-Project'],
//   }),
// );

// // 헬스 체크 — 무인증
// app.get('/health', (c) => c.json({ ok: true, service: 'krpii-gateway' }));
// app.get('/v1/version', (c) => c.json({ version: c.env.KRPII_VERSION }));

// // OpenAI 호환 경로: /v1/chat/completions, /v1/models
// app.route('/v1', openaiRouter);

// // Anthropic 호환 경로: /v1/messages
// // 같은 prefix지만 라우터 내부 path가 다르므로 충돌 없음
// app.route('/v1', anthropicRouter);

// // 알 수 없는 경로는 404
// app.notFound((c) =>
//   c.json(
//     {
//       error: {
//         type: 'not_found',
//         message: `Route ${c.req.method} ${c.req.path} not found`,
//       },
//     },
//     404,
//   ),
// );

// // 전역 에러 핸들러
// app.onError((err, c) => {
//   console.error('Unhandled error:', err);
//   return c.json(
//     {
//       error: {
//         type: 'server_error',
//         message: 'Internal server error',
//         request_id: c.req.header('x-request-id'),
//       },
//     },
//     500,
//   );
// });

// export default app;

/**
 * KrPII Gateway — Cloudflare Workers 메인 진입점.
 *
 * 라우팅:
 *   GET  /health                    헬스 체크
 *   GET  /v1/version                버전 정보
 *
 *   GET  /demo                      데모 안내
 *   POST /demo/detect               PII 탐지·마스킹 데모 (LLM 호출 X, 인증 단순)
 *
 *   POST /v1/chat/completions       OpenAI 호환 (가상키 인증)
 *   GET  /v1/models                 OpenAI 호환
 *   POST /v1/messages               Anthropic 호환
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import type { Env } from './types';
import { openaiRouter } from './handlers/openai';
import { anthropicRouter } from './handlers/anthropic';
import { echoRouter } from './handlers/echo';

const app = new Hono<{ Bindings: Env }>();

app.use('*', logger());
app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'x-api-key',
      'x-demo-key',
      'anthropic-version',
      'anthropic-beta',
      'OpenAI-Organization',
      'OpenAI-Project',
    ],
  }),
);

// 헬스 체크 — 무인증
app.get('/health', (c) => c.json({ ok: true, service: 'krpii-gateway' }));
app.get('/v1/version', (c) => c.json({ version: c.env.KRPII_VERSION }));

// Echo 데모 — /v1 밖으로 분리해서 auth 미들웨어 회피
// 자체 인증 (X-Demo-Key) 사용
app.route('/demo', echoRouter);

// OpenAI 호환 경로: /v1/chat/completions, /v1/models
app.route('/v1', openaiRouter);

// Anthropic 호환 경로: /v1/messages
app.route('/v1', anthropicRouter);

// 알 수 없는 경로는 404
app.notFound((c) =>
  c.json(
    {
      error: {
        type: 'not_found',
        message: `Route ${c.req.method} ${c.req.path} not found`,
      },
    },
    404,
  ),
);

// 전역 에러 핸들러
app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json(
    {
      error: {
        type: 'server_error',
        message: 'Internal server error',
        request_id: c.req.header('x-request-id'),
      },
    },
    500,
  );
});

export default app;