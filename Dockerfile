FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_DEFAULT_WORKSTATION=true
RUN npm run build

FROM maven:3.9-eclipse-temurin-17 AS backend
WORKDIR /build
COPY backend/pom.xml ./
COPY backend/src ./src
COPY --from=frontend /build/dist ./src/main/resources/static
RUN mvn -B -DskipTests package && cp target/music-platform-*.jar /music-platform.jar

FROM python:3.12-slim-bookworm
RUN apt-get update \
    && apt-get install -y --no-install-recommends openjdk-17-jre-headless fluidsynth curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY agent/gpt_music_pipeline/requirements.txt /tmp/music-requirements.txt
RUN pip install --no-cache-dir -r /tmp/music-requirements.txt \
    && rm /tmp/music-requirements.txt \
    && useradd --system --uid 10001 --create-home composer
COPY agent/ ./agent/
COPY --from=backend /music-platform.jar ./music-platform.jar
RUN mkdir -p /app/data/outputs/uploads \
    && ln -s /app/data/outputs /app/agent/gpt_music_pipeline/outputs \
    && chown -R composer /app/data
USER composer
ENV SPRING_DATASOURCE_URL=jdbc:sqlite:/app/data/music_platform.db \
    MUSIC_PLATFORM_OUTPUT_DIR=/app/data/outputs \
    MUSIC_PLATFORM_UPLOAD_UPLOAD_DIR=/app/data/outputs/uploads \
    MUSIC_PLATFORM_PIPELINE_SCRIPT_DIR=/app/agent/gpt_music_pipeline \
    MUSIC_PLATFORM_PIPELINE_FLUIDSYNTH_PATH=/usr/bin/fluidsynth \
    MUSIC_PYTHON=/usr/local/bin/python3 \
    PYTHONPATH=/app
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/music-platform.jar"]
