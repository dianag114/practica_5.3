import re
import unicodedata
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

WORD_GUARD = re.compile(
    r"\b(?:no|ni|nunca|jamas|tampoco|quizas?|tal vez|o|u|y|e|luego|despues|"
    r"tambien|primero|mientras|seguido|ignora|inventa|select|http|json)\b"
)
MOVEMENT = re.compile(
    r"\b(?:avanza(?:r)?|adelanta(?:r)?|retrocede(?:r)?|gira(?:r)?|rota(?:r)?|dobla(?:r)?|"
    r"vira(?:r)?|sube|subir|levanta(?:r)?|eleva(?:r)?|baja(?:r)?|desciende|deten(?:er|te|la)?|"
    r"frena(?:r)?|mueve|mover|para(?:r)?|alto|stop|abre|abrir|cierra|cerrar|extiende|"
    r"extender|recoge|recoger|retrae|retraer|carga(?:r)?|descarga(?:r)?|vuelca|volcar)\b"
)


def normalized(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


class Entry(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    codigo: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_.:-]+$")
    descripcion: str = Field(min_length=1, max_length=240)
    detener: bool = False


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    valido: bool
    transcripcion: str = Field(max_length=500)
    codigo: str | None
    duracion_ms: int

    @model_validator(mode="after")
    def check_values(self):
        if self.valido:
            if not self.transcripcion.strip() or not self.codigo or not 500 <= self.duracion_ms <= 1000:
                raise ValueError("Propuesta válida fuera de rango")
        elif self.codigo is not None or self.duracion_ms != 0:
            raise ValueError("Un rechazo requiere código nulo y duración cero")
        return self

    def authorize(self, catalog: tuple[Entry, ...]):
        if not self.valido:
            return self
        if self.codigo not in {entry.codigo for entry in catalog}:
            raise ValueError("Código fuera del catálogo autorizado")
        text = normalized(self.transcripcion)
        verbs = MOVEMENT.findall(text)
        # La preposición «para» no cuenta como una segunda orden.
        if len(verbs) > 1:
            verbs = [verb for verb in verbs if verb != "para"]
        if WORD_GUARD.search(text) or len(verbs) > 1 or re.search(r"\bsi\b.{0,25}\b(?:puedes|quieres)\b", text):
            return Proposal(valido=False, transcripcion=self.transcripcion, codigo=None, duracion_ms=0)
        return self


ProviderName = Literal["gemini", "groq"]
