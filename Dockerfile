# Single-container Dockerfile for 24/7 Free Cloud Hosting (Hugging Face Spaces / Render / Fly.io)
FROM node:20-alpine AS frontend-builder
WORKDIR /frontend
COPY frontend/package.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

FROM python:3.11-slim
WORKDIR /app

COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY --from=frontend-builder /frontend/dist ./static

# Hugging Face Spaces uses port 7860
EXPOSE 7860
CMD sh -c "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"
