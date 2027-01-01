FROM python:3.11-slim

COPY --from=denoland/deno:bin /deno /usr/local/bin/deno
ENV DENO_DIR=/tmp/deno
ENV XDG_CACHE_HOME=/tmp/.cache

WORKDIR /app
COPY requirements-server.txt .
ARG YTDLP_CACHE_BUST=2027-01-01-v1
RUN echo "Refreshing yt-dlp layer: ${YTDLP_CACHE_BUST}" \
    && pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir --upgrade -r requirements-server.txt

COPY server.py .
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-8000}"]
