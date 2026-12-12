FROM eceasy/cli-proxy-api:v8.0.47
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY config.yaml /CLIProxyAPI/config.yaml
COPY start.sh /start.sh
ENTRYPOINT ["/bin/sh", "/start.sh"]
