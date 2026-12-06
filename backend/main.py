import asyncio
from collections import deque
from contextlib import suppress
from io import BytesIO
import hmac
import json
import os
from pathlib import Path
import time
from typing import Annotated
import wave

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Security, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import TypeAdapter

from providers import ADAPTERS, Audio, InvalidProviderResponse, ProviderUnavailable
from schemas import Entry, Proposal, ProviderName

load_dotenv(Path(__file__).with_name(".env"))
AUDIO_MAX = 2 * 1024 * 1024
MULTIPART_MAX = AUDIO_MAX + 16 * 1024
SAMPLE_RATE = 16000
MAX_SECONDS = 8
CATALOG_TYPE = TypeAdapter(tuple[Entry, ...])
FORMATS = {
    "audio/webm": ({"matroska", "webm"}, {"opus", "vorbis"}),
    "audio/ogg": ({"ogg"}, {"opus", "vorbis"}),
    "audio/mp4": ({"mov", "mp4", "m4a"}, {"aac", "alac", "opus"}),
    "audio/wav": ({"wav"}, {"pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_u8"}),
}
TOKENS = tuple(
    token.encode("utf-8")
    for token in os.getenv("VOICE_TOKENS", "").split(",")
    if len(token.strip()) >= 32 and token == token.strip()
)
CATALOG = CATALOG_TYPE.validate_json(os.getenv("COMMAND_CATALOG_JSON", "[]"))
if CATALOG and (
    len({entry.codigo for entry in CATALOG}) != len(CATALOG)
    or sum(entry.detener for entry in CATALOG) != 1
):
    raise ValueError("El catálogo requiere códigos únicos y una sola entrada DETENER")

RATE_LIMIT = int(os.getenv("VOICE_REQUESTS_PER_MINUTE", "5"))
if RATE_LIMIT < 1:
    raise ValueError("VOICE_REQUESTS_PER_MINUTE debe ser positivo")
rate_windows = {token: deque() for token in TOKENS}
provider_slots = asyncio.Semaphore(4)
bearer = HTTPBearer(auto_error=False)


class VoiceRequestLimit:
    """Limita el multipart antes de que FastAPI lo analice o lo lleve a disco."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] != "/voice/interpret" or scope["method"] != "POST":
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        authorization = headers.get(b"authorization", b"")
        token = next((value for value in TOKENS if hmac.compare_digest(authorization, b"Bearer " + value)), None)
        if token is None:
            return await JSONResponse(
                {"detail": "Credencial de voz inválida"}, status_code=401, headers={"WWW-Authenticate": "Bearer"}
            )(scope, receive, send)
        if not CATALOG:
            return await JSONResponse({"detail": "Catálogo real sin configurar"}, status_code=503)(scope, receive, send)
        if not headers.get(b"content-type", b"").lower().startswith(b"multipart/form-data;"):
            return await JSONResponse({"detail": "Se requiere multipart/form-data"}, status_code=415)(scope, receive, send)
        now = time.monotonic()
        history = rate_windows[token]
        while history and history[0] <= now - 60:
            history.popleft()
        if len(history) >= RATE_LIMIT:
            retry = str(max(1, int(60 - (now - history[0])) + 1))
            return await JSONResponse(
                {"detail": "Límite de voz alcanzado"}, status_code=429, headers={"Retry-After": retry}
            )(scope, receive, send)
        history.append(now)
        body = bytearray()
        try:
            async with asyncio.timeout(6):
                while True:
                    part = await receive()
                    if part["type"] == "http.disconnect":
                        return
                    body.extend(part.get("body", b""))
                    if len(body) > MULTIPART_MAX:
                        return await JSONResponse({"detail": "Audio mayor de 2 MB"}, status_code=413)(scope, receive, send)
                    if not part.get("more_body"):
                        break
        except TimeoutError:
            return await JSONResponse({"detail": "Tiempo de carga agotado"}, status_code=408)(scope, receive, send)

        delivered = False

        async def bounded_receive():
            nonlocal delivered
            if delivered:
                return await receive()
            delivered = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        return await self.app(scope, bounded_receive, send)


app = FastAPI(title="Excavadora IA · Servicio de voz", version="1.0.0")
app.add_middleware(VoiceRequestLimit)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.getenv("VOICE_ALLOWED_ORIGINS", "").split(",") if origin.strip()],
    allow_methods=["POST"],
    allow_headers=["Authorization", "Content-Type"],
)


async def audio_process(program: str, flags: list[str], data: bytes) -> bytes:
    try:
        proc = await asyncio.create_subprocess_exec(
            program, *flags, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
    except FileNotFoundError as error:
        raise HTTPException(503, "Instala ffmpeg y ffprobe en el servidor") from error
    try:
        output, _ = await asyncio.wait_for(proc.communicate(data), timeout=4)
    except (TimeoutError, asyncio.CancelledError):
        with suppress(ProcessLookupError):
            proc.kill()
        await proc.wait()
        raise
    if proc.returncode:
        raise HTTPException(415, "No se pudo leer el contenedor de audio")
    return output


async def normalize_audio(data: bytes, mime: str) -> Audio | None:
    format_names, codecs = FORMATS[mime]
    raw = await audio_process("ffprobe", [
        "-v", "error", "-protocol_whitelist", "pipe", "-show_entries", "stream=codec_type,codec_name:format=format_name",
        "-of", "json", "-i", "pipe:0",
    ], data)
    report = json.loads(raw)
    streams = report.get("streams", [])
    detected = set(report.get("format", {}).get("format_name", "").split(","))
    if not (detected & format_names) or len(streams) != 1 or streams[0].get("codec_type") != "audio" or streams[0].get("codec_name") not in codecs:
        raise HTTPException(415, "El contenido no coincide con el MIME declarado")
    pcm = await audio_process("ffmpeg", [
        "-v", "error", "-threads", "1", "-protocol_whitelist", "pipe", "-i", "pipe:0",
        "-t", "8.1", "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le", "pipe:1",
    ], data)
    samples = len(pcm) // 2
    if samples > SAMPLE_RATE * MAX_SECONDS:
        raise HTTPException(422, "El audio supera 8 segundos")
    if samples < SAMPLE_RATE // 5:
        return None
    wave_samples = memoryview(pcm).cast("h")
    peak = max(map(abs, wave_samples))
    if peak < 260:
        return None
    buf = BytesIO()
    with wave.open(buf, "wb") as output:
        output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        output.writeframes(pcm)
    return Audio(buf.getvalue())


async def checked_audio(audio: UploadFile) -> tuple[bytes, str]:
    mime = (audio.content_type or "").split(";", 1)[0].lower()
    try:
        if mime not in FORMATS:
            raise HTTPException(415, "Formato de audio no permitido")
        data = await audio.read(AUDIO_MAX + 1)
    finally:
        await audio.close()
    if not data:
        raise HTTPException(422, "Grabación vacía")
    if len(data) > AUDIO_MAX:
        raise HTTPException(413, "Audio mayor de 2 MB")
    return data, mime


@app.post("/voice/interpret", response_model=Proposal)
async def interpret(
    proveedor: Annotated[ProviderName, Form()],
    _credentials: Annotated[HTTPAuthorizationCredentials | None, Security(bearer)],
    audio: Annotated[UploadFile | None, File()] = None,
    texto: Annotated[str | None, Form(max_length=500)] = None,
):
    if (audio is None) == (texto is None):
        if audio is not None:
            await audio.close()
        raise HTTPException(422, "Envía audio o una transcripción")
    transcript = texto.strip() if texto is not None else None
    if transcript == "":
        raise HTTPException(422, "La transcripción está vacía")
    try:
        async with asyncio.timeout(19):
            async with provider_slots:
                speech = transcript
                if audio is not None:
                    speech = await normalize_audio(*await checked_audio(audio))
                result = (await ADAPTERS[proveedor](speech, CATALOG) if speech else
                          Proposal(valido=False, transcripcion="", codigo=None, duracion_ms=0))
    except HTTPException:
        raise
    except TimeoutError as error:
        raise HTTPException(504, "Tiempo de interpretación agotado") from error
    except ProviderUnavailable as error:
        raise HTTPException(503, "Proveedor sin configurar") from error
    except InvalidProviderResponse as error:
        raise HTTPException(502, "JSON de IA inválido o fuera del catálogo") from error
    except Exception as error:
        if getattr(error, "status_code", None) == 429 or getattr(error, "code", None) in (429, "RESOURCE_EXHAUSTED"):
            raise HTTPException(429, "Cuota del proveedor agotada") from error
        raise HTTPException(502, "El proveedor no pudo interpretar la voz") from error
    return JSONResponse(content=result.model_dump(), headers={"Cache-Control": "no-store"})
