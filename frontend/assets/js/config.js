export const limits = Object.freeze({
  audioMs: 8000,
  audioBytes: 2 * 1024 * 1024,
  proposalMs: 20000,
  restTimeoutMs: 5000,
  voiceTimeoutMs: 23000,
});

export const localCatalog = Object.freeze([
  { code: 'SIM_AVANZAR', label: 'Avanzar', example: 'Avanza despacio', pattern: /^(?:avanza(?:r)?|(?:mueve|move|lleva|ve|sigue|conduce) (?:la excavadora )?(?:hacia |para )?adelante|adelante)$/ },
  { code: 'SIM_RETROCEDER', label: 'Retroceder', example: 'Da marcha atrás', pattern: /^(?:retrocede(?:r)?|da(?:r)? marcha atras|(?:ve|mueve|lleva) (?:la excavadora )?(?:hacia |para )?atras|atras)$/ },
  { code: 'SIM_GIRAR_IZQUIERDA', label: 'Girar a la izquierda', example: 'Gira a la izquierda', pattern: /^(?:gira(?:r)?|dobla(?:r)?|vira(?:r)?) (?:hacia |a (?:la )?)?izquierda$/ },
  { code: 'SIM_GIRAR_DERECHA', label: 'Girar a la derecha', example: 'Gira a la derecha', pattern: /^(?:gira(?:r)?|dobla(?:r)?|vira(?:r)?) (?:hacia |a (?:la )?)?derecha$/ },
  { code: 'SIM_SUBIR_BRAZO', label: 'Subir el brazo', example: 'Levanta el brazo', pattern: /^(?:(?:sube|subir|levanta|levantar|eleva|elevar) (?:el )?(?:brazo|la pala|la pluma|el cuchar[oó]n))$/ },
  { code: 'SIM_BAJAR_BRAZO', label: 'Bajar el brazo', example: 'Baja el brazo', pattern: /^(?:(?:baja|bajar|desciende) (?:el )?(?:brazo|la pala|la pluma|el cuchar[oó]n))$/ },
  { code: 'SIM_DETENER', label: 'Detener', example: 'Detén la excavadora', pattern: /^(?:deten(?:er|te|la)?(?: la excavadora)?|para(?:r)?(?: la excavadora)?|alto|stop|frena(?:r)?)$/ },
]);

// Complete únicamente con el Swagger y el contrato WSS suministrados para el vehículo virtual.
export const remote = Object.freeze({
  voiceUrl: '',
  apiBase: '',
  wsUrl: '',
  vehicleId: '',
  bridge: null,
});

export const allowedAudioTypes = [
  'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg',
];
