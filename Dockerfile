# UNTESTED in the authoring environment (no Docker available there). Build artifacts first: python train.py
# Build:  docker build -t reelmatch .      Run:  docker run --rm -p 8000:8000 reelmatch     Open http://localhost:8000
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py ./
COPY recsys/ recsys/
COPY artifacts/ artifacts/
COPY --from=web /web/dist frontend/dist
ENV RECOMMENDER_DB=/data/demo.sqlite3
VOLUME /data
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
