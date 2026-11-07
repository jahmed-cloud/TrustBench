# Azure CLI sign-in agent (optional, profile "tools"): docker compose --profile tools up -d entra-cli
FROM mcr.microsoft.com/azure-cli:latest
ENV AZURE_CORE_COLLECT_TELEMETRY=false \
    AZURE_CORE_LOGIN_EXPERIENCE_V2=off \
    PYTHONUNBUFFERED=1
COPY apps/entra-cli/agent.py /agent/agent.py
EXPOSE 7100
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD curl -fsS http://localhost:7100/healthz || exit 1
# The Azure CLI image ships Python; use it to run the stdlib-only agent.
CMD ["sh", "-c", "exec \"$(command -v python3 || echo /usr/bin/python3)\" /agent/agent.py"]
