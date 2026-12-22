FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FLOW_PRODUCTION=1 \
    DATA_DIR=/data

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY run.py ./
COPY app ./app

RUN useradd --create-home --uid 1000 flow \
    && mkdir -p /data \
    && chown -R flow:flow /data /app
USER flow

EXPOSE 5000

CMD ["python", "run.py"]
