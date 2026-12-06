import io
import json
import math
import os
from pathlib import Path
import struct
import sys
import unittest
from unittest.mock import patch
import wave

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
TEST_TOKEN = "test-token-" + "x" * 32
TEST_GUARD = {
    "VOICE_TOKENS": TEST_TOKEN,
    "VOICE_REQUESTS_PER_MINUTE": "5",
    "COMMAND_CATALOG_JSON": json.dumps([
        {"codigo": "TEST_BRAZO", "descripcion": "Subir brazo"},
        {"codigo": "TEST_STOP", "descripcion": "Detener", "detener": True},
    ]),
}
with patch.dict(os.environ, TEST_GUARD):
    from main import app, rate_windows
    from providers import ADAPTERS, InvalidProviderResponse, read_response
    from schemas import Entry, Proposal


def wave_file(seconds, *, silence=False):
    with io.BytesIO() as buf:
        with wave.open(buf, "wb") as file:
            file.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
            file.writeframes(b"".join(
                struct.pack("<h", 0 if silence else round(2500 * math.sin(2 * math.pi * 290 * i / 16000)))
                for i in range(int(16000 * seconds))
            ))
        return buf.getvalue()


class VoiceTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.headers = {"Authorization": "Bearer " + TEST_TOKEN}
        next(iter(rate_windows.values())).clear()

    def tearDown(self):
        self.client.close()

    def upload(self, data, mime="audio/wav", provider="gemini", auth=True):
        return self.client.post(
            "/voice/interpret", headers=self.headers if auth else {},
            data={"proveedor": provider}, files={"audio": ("voice.wav", data, mime)},
        )

    def test_auth_and_openapi(self):
        self.assertEqual(self.upload(b"", auth=False).status_code, 401)
        self.assertIn("/voice/interpret", self.client.get("/openapi.json").json()["paths"])

    def test_limits(self):
        self.assertEqual(self.upload(b"webm", "application/json").status_code, 415)
        self.assertEqual(self.upload(wave_file(.3), "audio/webm").status_code, 415)
        self.assertEqual(self.upload(wave_file(8.15)).status_code, 422)
        self.assertEqual(self.upload(b"x" * (2 * 1024 * 1024 + 1)).status_code, 413)

    def test_silence(self):
        response = self.upload(wave_file(.35, silence=True))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), dict(valido=False, transcripcion="", codigo=None, duracion_ms=0))

    def test_provider_adapters_and_rate_limit(self):
        async def fake(audio, catalog):
            self.assertEqual(audio.data[:4], b"RIFF")
            return Proposal(valido=True, transcripcion="sube el brazo", codigo="TEST_BRAZO", duracion_ms=500)
        with patch.dict(ADAPTERS, {"gemini": fake, "groq": fake}):
            audio = wave_file(.35)
            for provider in ("gemini", "groq", "gemini", "groq", "gemini"):
                response = self.upload(audio, provider=provider)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["codigo"], "TEST_BRAZO")
            self.assertEqual(self.upload(audio).status_code, 429)

    def test_transcript_reaches_provider_without_retranscribing_audio(self):
        self.client.headers.update(self.headers)
        phrase = "sube el brazo"

        async def fake(speech, catalog):
            self.assertEqual(speech, phrase)
            return Proposal(valido=True, transcripcion=speech, codigo=catalog[0].codigo, duracion_ms=500)

        with patch.dict(ADAPTERS, {"gemini": fake}):
            response = self.client.post(
                "/voice/interpret", data={"proveedor": "gemini"}, files={"texto": (None, phrase)},
            )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["transcripcion"], phrase)
        response = self.client.post(
            "/voice/interpret", data={"proveedor": "gemini"}, files={"texto": (None, "x" * 501)},
        )
        self.assertEqual(response.status_code, 422)
        response = self.client.post(
            "/voice/interpret", data={"proveedor": "gemini"},
            files={"texto": (None, phrase), "audio": ("voice.wav", wave_file(.35), "audio/wav")},
        )
        self.assertEqual(response.status_code, 422)

    def test_provider_failure_codes(self):
        class QuotaError(Exception):
            status_code = 429
        async def quota(*_):
            raise QuotaError
        async def timeout(*_):
            raise TimeoutError
        async def invalid(*_):
            raise InvalidProviderResponse
        for adapter, code in [(quota, 429), (timeout, 504), (invalid, 502)]:
            with patch.dict(ADAPTERS, {"gemini": adapter}):
                self.assertEqual(self.upload(wave_file(.35)).status_code, code)

    def test_proposals_reject_invalid_and_unsafe(self):
        catalog = (Entry(codigo="TEST_BRAZO", descripcion="Subir brazo"),)
        valid = dict(valido=True, transcripcion="sube el brazo", codigo="TEST_BRAZO", duracion_ms=500)
        for replacement in (dict(codigo="extra"), dict(duracion_ms=-1), dict(duracion_ms="500"), dict(duracion_ms=1001), dict(valido=1)):
            with self.assertRaises(InvalidProviderResponse):
                read_response(json.dumps({**valid, **replacement}), catalog)
        for phrase in ("no subas el brazo", "sube y baja el brazo", "sube el brazo gira a la izquierda", "sube o baja el brazo"):
            result = read_response(json.dumps({**valid, "transcripcion": phrase}), catalog)
            self.assertFalse(result.valido)
            self.assertIsNone(result.codigo)


if __name__ == "__main__":
    unittest.main()
