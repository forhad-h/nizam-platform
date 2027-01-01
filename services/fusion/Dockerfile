# Nizam track fusion service (Plan 09).
FROM python:3.13-slim
# The base image's packages as of today's security updates (CI scans the image).
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir "uv>=0.11,<0.12"
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY nizam_fusion ./nizam_fusion
RUN uv sync --frozen --no-dev
EXPOSE 8090
USER nobody
CMD ["/app/.venv/bin/uvicorn", "nizam_fusion.app:app", "--host", "0.0.0.0", "--port", "8090"]
