FROM brainicism/bgutil-ytdlp-pot-provider:deno AS bgutil
FROM python:3.11-slim

COPY --from=denoland/deno:bin /deno /usr/local/bin/deno
COPY --from=bgutil /app /opt/bgutil
ENV DENO_DIR=/opt/bgutil/.cache/deno
ENV DENO_NO_PROMPT=1
ENV DENO_NO_UPDATE_CHECK=1
ENV XDG_CACHE_HOME=/tmp/.cache

WORKDIR /app
COPY requirements-server.txt .
ARG YTDLP_CACHE_BUST=2027-01-01-v2
RUN echo "Refreshing yt-dlp + bgutil + pycryptodome layer: ${YTDLP_CACHE_BUST}" \
    && pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir --upgrade -r requirements-server.txt

COPY discord_rpc.py .
COPY server.py .
CMD ["sh", "-c", "(cd /opt/bgutil && deno run --allow-env --allow-net --allow-ffi=/opt/bgutil/node_modules --allow-read=/opt/bgutil/node_modules /opt/bgutil/src/main.ts --host 127.0.0.1 --port 4416) & exec uvicorn server:app --host 0.0.0.0 --port ${PORT:-8000}"]
