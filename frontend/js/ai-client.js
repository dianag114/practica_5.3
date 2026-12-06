import { limits, localCatalog } from './config.js';

const shape = ['valido', 'transcripcion', 'codigo', 'duracion_ms'];
const unsafe = /\b(?:no|ni|nunca|jamas|tampoco|quizas?|tal vez|o|u|y|e|luego|despues|tambien|primero|mientras|seguido|ignora|inventa|select|http|json)\b/;
const modifiers = /^(?:por favor |puedes |podrias |quisiera que |quiero que )+|(?: por favor| despacio| lento| lentamente| un poco| levemente)+$/g;

export function normalizeSpeech(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9_ ]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function validateProposal(value, catalog) {
  if (!value || Object.keys(value).length !== shape.length || !shape.every(key => Object.hasOwn(value, key)) ||
      typeof value.valido !== 'boolean' || typeof value.transcripcion !== 'string' ||
      value.transcripcion.length > 500 || !Number.isInteger(value.duracion_ms)) {
    throw new Error('JSON de voz inválido');
  }
  if (!value.valido) {
    if (value.codigo !== null || value.duracion_ms !== 0) throw new Error('Rechazo de IA inválido');
    return value;
  }
  const speech = normalizeSpeech(value.transcripcion);
  const command = typeof value.codigo === 'string' && catalog.find(item => item.code === value.codigo);
  if (!speech || unsafe.test(speech) || !command || value.duracion_ms < 500 || value.duracion_ms > 1000) {
    throw new Error('Propuesta fuera del catálogo o del rango permitido');
  }
  return value;
}

export function interpretLocally(text) {
  const transcription = text.trim().slice(0, 500);
  const normalized = normalizeSpeech(transcription);
  const instruction = normalized.replace(modifiers, '').trim();
  const matches = unsafe.test(normalized) ? [] : localCatalog.filter(item => item.pattern.test(instruction));
  return matches.length === 1
    ? { valido: true, transcripcion: transcription, codigo: matches[0].code, duracion_ms: 500 }
    : { valido: false, transcripcion: transcription, codigo: null, duracion_ms: 0 };
}

export async function interpretAudio({ url, token, provider, recording, signal }) {
  const data = new FormData();
  const format = recording.blob.type.split(';')[0].split('/')[1];
  data.append('audio', recording.blob, 'voz.' + (format === 'mp4' ? 'm4a' : format));
  data.append('proveedor', provider);
  const timeout = AbortSignal.timeout(limits.voiceTimeoutMs);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: data,
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (timeout.aborted) throw new Error('Tiempo de espera de IA agotado');
    throw error;
  }
  if (response.status === 429) throw new Error('Cuota de IA agotada (429)');
  if (!response.ok) throw new Error('El servicio de voz respondió HTTP ' + response.status);
  try {
    return await response.json();
  } catch {
    throw new Error('El servicio de voz devolvió JSON inválido');
  }
}
