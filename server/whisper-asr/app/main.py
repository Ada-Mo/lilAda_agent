import asyncio
import hmac
import logging
import os
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse
from faster_whisper import WhisperModel

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("whisper-asr")

API_TOKEN = os.getenv("WHISPER_API_TOKEN", "")
MODEL_NAME = os.getenv("WHISPER_MODEL", "base")
DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
CPU_THREADS = int(os.getenv("WHISPER_CPU_THREADS", "2"))
MAX_AUDIO_BYTES = int(os.getenv("WHISPER_MAX_AUDIO_BYTES", str(2 * 1024 * 1024)))

model: WhisperModel | None = None
transcribe_lock = asyncio.Semaphore(1)


def error_response(error: str, status_code: int) -> JSONResponse:
    return JSONResponse({"ok": False, "error": error}, status_code=status_code)


def transcribe_file(path: Path) -> tuple[str, str]:
    if model is None:
        raise RuntimeError("model_not_loaded")

    segments, info = model.transcribe(
        str(path),
        language="zh",
        beam_size=1,
        vad_filter=True,
        condition_on_previous_text=False,
    )
    text = "".join(segment.text for segment in segments).strip()
    language = info.language or "zh"
    return text, language


@asynccontextmanager
async def lifespan(_: FastAPI):
    global model

    if not API_TOKEN:
        raise RuntimeError("WHISPER_API_TOKEN is required")

    logger.info(
        "loading model=%s device=%s compute_type=%s",
        MODEL_NAME,
        DEVICE,
        COMPUTE_TYPE,
    )
    model = WhisperModel(
        MODEL_NAME,
        device=DEVICE,
        compute_type=COMPUTE_TYPE,
        cpu_threads=CPU_THREADS,
    )
    logger.info("model loaded")
    yield
    model = None


app = FastAPI(
    title="AdaListen Whisper ASR",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@app.get("/health")
async def health():
    return {
        "ok": True,
        "model": MODEL_NAME,
        "ready": model is not None,
    }


@app.post("/v1/asr/transcribe")
async def transcribe(
    request: Request,
    authorization: str | None = Header(default=None),
    x_device_id: str | None = Header(default=None),
):
    expected = f"Bearer {API_TOKEN}"
    if authorization is None or not hmac.compare_digest(authorization, expected):
        return error_response("unauthorized", 401)

    if not x_device_id or len(x_device_id) > 128:
        return error_response("invalid_device_id", 400)

    content_type = request.headers.get("content-type", "").lower()
    if not content_type.startswith("audio/wav"):
        return error_response("content_type_must_be_audio_wav", 415)

    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_AUDIO_BYTES:
                return error_response("audio_too_large", 413)
        except ValueError:
            return error_response("invalid_content_length", 400)

    audio = await request.body()
    if len(audio) < 44:
        return error_response("invalid_wav", 400)
    if len(audio) > MAX_AUDIO_BYTES:
        return error_response("audio_too_large", 413)
    if audio[:4] != b"RIFF" or audio[8:12] != b"WAVE":
        return error_response("invalid_wav", 400)

    temp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(prefix="arcs-", suffix=".wav", delete=False) as temp:
            temp.write(audio)
            temp_path = Path(temp.name)

        logger.info("transcribing device=%s bytes=%d", x_device_id, len(audio))
        async with transcribe_lock:
            text, language = await asyncio.to_thread(transcribe_file, temp_path)

        if not text:
            return error_response("no_speech", 422)

        logger.info(
            "transcribed device=%s language=%s text_bytes=%d",
            x_device_id,
            language,
            len(text.encode("utf-8")),
        )
        return {
            "ok": True,
            "text": text,
            "language": language,
        }
    except Exception:
        logger.exception("transcription failed for device=%s", x_device_id)
        return error_response("transcription_failed", 500)
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)
