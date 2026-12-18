FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CHARACTER_ROOT=/data/characters \
    VOICE_MODELS_DIR=/data/models \
    VOICE_DEVICE=auto
RUN useradd -m -u 1000 aibovoice \
    && mkdir -p /data/models /data/characters \
    && chown aibovoice:aibovoice /data/models /data/characters
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY config.py schemas.py characters.py audio.py backends.py main.py ./
USER aibovoice
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
