FROM python:3.12-slim
WORKDIR /workspace
COPY services/ai-service/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && useradd -m studio
COPY packages/edl/schema packages/edl/schema
COPY services/ai-service/app services/ai-service/app
USER studio
EXPOSE 3793
CMD ["python", "-m", "uvicorn", "app.main:app", "--app-dir", "services/ai-service", "--host", "0.0.0.0", "--port", "3793"]
