FROM node:22-slim AS frontend-build

WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --registry=https://registry.npmmirror.com
COPY . .
RUN npm run build

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    APP_DATABASE_PATH=/app/data/regulatory-platform.db \
    MUSEUM_UPLOAD_DIRECTORY=/app/data/uploads/museum \
    LIBRARY_BOOK_UPLOAD_DIRECTORY=/app/data/uploads/library-books

WORKDIR /app
RUN addgroup --system app && adduser --system --ingroup app app

COPY server/requirements.txt ./server/requirements.txt
RUN pip install --no-cache-dir -i https://mirrors.aliyun.com/pypi/simple -r server/requirements.txt
COPY --chown=app:app server ./server
COPY --from=frontend-build --chown=app:app /build/dist ./dist
RUN mkdir -p /app/data/uploads/museum /app/data/uploads/library-books && chown -R app:app /app

USER app
EXPOSE 8080
CMD ["sh", "-c", "exec uvicorn server.app.main:app --host 0.0.0.0 --port \"${PORT:-8080}\""]
