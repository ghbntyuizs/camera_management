FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY scripts/fake-cameras.sh scripts/start-fake-cameras.sh /app/scripts/
RUN sed -i 's/\r$//' /app/scripts/*.sh
USER nobody
ENTRYPOINT ["bash", "/app/scripts/start-fake-cameras.sh"]
