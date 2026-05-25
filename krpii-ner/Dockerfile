# ────────────────────────────────────────────────────
# Stage 1: 의존성 빌드 (CPU-only torch 사용 — 이미지 크기 절약)
# ────────────────────────────────────────────────────
FROM python:3.11-slim AS builder

WORKDIR /build

# torch CPU 버전만 (GPU 버전은 1GB+, 우린 안 씀)
RUN pip install --no-cache-dir --upgrade pip

COPY pyproject.toml ./
RUN pip install --no-cache-dir --user \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    "torch>=2.4.0" "transformers>=4.45.0" "tokenizers>=0.20.0" \
    "fastapi>=0.115.0" "uvicorn[standard]>=0.32.0" \
    "pydantic>=2.9.0" "numpy>=1.26.0"

# 모델을 빌드 시 다운로드 — 콜드 스타트 가속
ARG NER_MODEL=Leo97/KoELECTRA-small-v3-modu-ner
ENV HF_HOME=/build/.hf_cache
RUN python -c "from transformers import AutoTokenizer, AutoModelForTokenClassification; \
    AutoTokenizer.from_pretrained('${NER_MODEL}'); \
    AutoModelForTokenClassification.from_pretrained('${NER_MODEL}')"

# ────────────────────────────────────────────────────
# Stage 2: 실행 이미지 (최소화)
# ────────────────────────────────────────────────────
FROM python:3.11-slim AS runtime

# 런타임 의존성만 — 빌드 도구 제외
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# 비루트 사용자
RUN useradd -r -u 1000 -m -d /app krpii
USER krpii
WORKDIR /app

# 빌더에서 파이썬 패키지 + 모델 캐시 복사
COPY --from=builder /root/.local /home/krpii/.local
COPY --from=builder /build/.hf_cache /home/krpii/.cache/huggingface

ENV PATH=/home/krpii/.local/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/home/krpii/.cache/huggingface \
    TORCH_THREADS=2 \
    ENV=production \
    PORT=8080

COPY --chown=krpii:krpii app ./app

EXPOSE 8080

# uvicorn으로 직접 실행 — gunicorn은 메모리 제한 환경에서 오버헤드
# workers=1: shared-cpu-1x 256MB에 1개만 가능 (모델 + 토크나이저 ~150MB)
CMD ["uvicorn", "app.main:app", \
     "--host", "0.0.0.0", \
     "--port", "8080", \
     "--workers", "1", \
     "--timeout-keep-alive", "30", \
     "--no-access-log"]
