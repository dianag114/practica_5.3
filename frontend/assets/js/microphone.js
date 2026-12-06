export const microphoneHelp = {
  blocked: 'Esta vista no tiene acceso al micrófono. Abre el panel en una pestaña del navegador.',
  denied: 'El micrófono está bloqueado. En los permisos del sitio, junto a la dirección, elige «Permitir» para Micrófono y recarga.',
  missing: 'El navegador no detecta un micrófono. Conecta uno o selecciona la entrada de audio en sus ajustes.',
  unavailable: 'El micrófono no está disponible. Comprueba que el sistema permita usarlo y que otra aplicación no lo esté ocupando.',
};

export function microphonePolicyBlocked() {
  const policy = document.permissionsPolicy || document.featurePolicy;
  return policy?.allowsFeature?.('microphone') === false;
}

export async function queryMicrophonePermission() {
  try {
    return await navigator.permissions?.query({ name: 'microphone' });
  } catch {
    return null;
  }
}
