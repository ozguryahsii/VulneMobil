FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY vm ./vm
RUN useradd --system --uid 10001 vm && install -d -o vm /data
USER vm
ENV PYTHONUNBUFFERED=1
CMD ["uvicorn", "vm.app:app", "--host", "0.0.0.0", "--port", "8787", "--no-server-header", "--no-access-log"]
