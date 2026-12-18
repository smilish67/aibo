"""Health endpoint for the independent voice process."""
from fastapi import FastAPI

app = FastAPI(docs_url=None, redoc_url=None)


@app.get("/health")
async def health():
    return {"status": "ok", "ready": False, "reason": "no_backend_loaded"}
