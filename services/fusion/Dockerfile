# Nizam track fusion service (Plan 09).
# Built in two stages: uv makes the virtual environment, and the image that runs
# keeps only that environment, with no uv or pip (their own bundled packages
# carry most of a Python image's known vulnerabilities; CI scans the image,
# scripts/image-scan.sh).
FROM python:3.13-slim AS build
RUN pip install --no-cache-dir "uv>=0.11,<0.12"
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY nizam_fusion ./nizam_fusion
RUN uv sync --frozen --no-dev

FROM python:3.13-slim
# The base image's packages as of today's security updates, and no pip.
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/* && \
    rm -rf /usr/local/lib/python3.13/site-packages/pip /usr/local/lib/python3.13/site-packages/pip-* \
      /usr/local/lib/python3.13/ensurepip/_bundled /usr/local/bin/pip /usr/local/bin/pip3*
WORKDIR /app
COPY --from=build /app /app
USER nobody
EXPOSE 8090
CMD ["/app/.venv/bin/uvicorn", "nizam_fusion.app:app", "--host", "0.0.0.0", "--port", "8090"]
