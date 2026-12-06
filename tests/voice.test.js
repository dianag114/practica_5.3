import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretLocally, validateProposal } from '../frontend/assets/js/ai-client.js';
import { CommandController, State } from '../frontend/assets/js/command-controller.js';
import { localCatalog } from '../frontend/assets/js/config.js';
import { WakePhrase } from '../frontend/assets/js/wake-voice.js';

const catalog = localCatalog.map(item => ({ ...item, stop: item.code === 'SIM_DETENER' }));
const valid = interpretLocally('Levanta el brazo');

test('cada ejemplo emite exactamente un código del catálogo local', () => {
  for (const item of catalog) {
    assert.equal(interpretLocally(item.example).codigo, item.code);
  }
});

test('frases negativas, múltiples, ajenas, incompletas y ambiguas se rechazan', () => {
  for (const phrase of ['', 'mueve', 'hola, ¿qué tal?', 'no subas el brazo', 'avanza y retrocede', 'gira a la izquierda o derecha', 'avanza retrocede', 'SIM_INVENTADO']) {
    assert.equal(interpretLocally(phrase).valido, false, phrase);
  }
  assert.equal(interpretLocally('¿Podrías, por favor, avanzar?').codigo, 'SIM_AVANZAR');
});

test('rechaza código desconocido, tipos erróneos, extras y límites inválidos', () => {
  assert.deepEqual(validateProposal(valid, catalog), valid);
  for (const value of [
    { codigo: 'INVENTADO' }, { duracion_ms: -1 }, { duracion_ms: 1001 },
    { duracion_ms: '500' }, { valido: 'true' }, { transcripcion: 21 },
    { transcripcion: 'no levantes el brazo' }, { transcripcion: 'levanta y baja' },
    { extra: true }, { codigo: null, duracion_ms: 500, valido: false },
  ]) {
    assert.throws(() => validateProposal({ ...valid, ...value }, catalog));
  }
});

test('exige armado y confirmación, permite un envío y un STOP directo', async () => {
  const sent = [];
  let snapshot;
  const controller = new CommandController({
    catalog: () => catalog,
    ready: () => true,
    notify: update => { snapshot = update; },
    transport: async (proposal, { stop }) => { sent.push({ proposal, stop }); return { status: 200 }; },
  });
  assert.equal(snapshot.state, State.DISARMED);
  controller.propose(valid);
  assert.equal(await controller.confirm(), null);
  assert.equal(sent.length, 0);
  controller.arm(true);
  await Promise.all([controller.confirm(), controller.confirm()]);
  assert.equal(sent.length, 1);
  await controller.stop();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].proposal.codigo, 'SIM_DETENER');
  assert.equal(sent[1].stop, true);
  assert.equal(snapshot.armed, false);
});

test('ignora una respuesta de movimiento que llega después de STOP', async () => {
  let resolveMovement;
  const controller = new CommandController({
    catalog: () => catalog,
    ready: () => true,
    notify: () => {},
    transport: (_, { stop }) => stop ? Promise.resolve({ status: 200 }) :
      new Promise(resolve => { resolveMovement = resolve; }),
  });
  controller.arm(true);
  controller.propose(valid);
  const movement = controller.confirm();
  assert.equal((await controller.stop()).code, 'SIM_DETENER');
  resolveMovement({ status: 200 });
  assert.equal(await movement, null);
});


test('infiere la dirección contraria sin aceptar alternativas ni negaciones', () => {
  const left = interpretLocally('Muévete al lado contrario de la derecha');
  assert.equal(left.codigo, 'SIM_GIRAR_IZQUIERDA');
  assert.equal(interpretLocally('Ve hacia el lado opuesto a la izquierda').codigo, 'SIM_GIRAR_DERECHA');
  assert.equal(interpretLocally('En el sentido contrario a la izquierda').codigo, 'SIM_GIRAR_DERECHA');
  assert.equal(interpretLocally('No te muevas al lado contrario de la derecha').valido, false);
  assert.equal(interpretLocally('Muévete al lado contrario de la derecha o detente').valido, false);
});

test('Ruki activa una sola orden dentro de su ventana y acepta la frase conjunta', () => {
  const wake = new WakePhrase();
  assert.equal(wake.consume('avanza', 500), null);
  assert.equal(wake.consume('No digas Ruki', 600), null);
  assert.deepEqual(wake.consume('¡Oye, Ruki!', 1000), { waiting: true });
  assert.deepEqual(wake.consume('gira a la derecha', 4310), { command: 'gira a la derecha' });
  assert.equal(wake.consume('retrocede', 4900), null);
  wake.consume('Ruki', 5000);
  assert.equal(wake.consume('avanza', 12000), null);
  assert.deepEqual(wake.consume('Ruqui, muévete al lado contrario de la derecha', 12001),
    { command: 'muévete al lado contrario de la derecha' });
});

test('el modo manos libres explícito envía la propuesta sin armar el panel manual', async () => {
  const sent = [];
  let snapshot;
  const controller = new CommandController({
    catalog: () => catalog,
    ready: () => true,
    notify: update => { snapshot = update; },
    transport: async proposal => { sent.push(proposal.codigo); return { status: 200 }; },
  });
  controller.propose(interpretLocally('Muévete al lado contrario de la derecha'));
  assert.equal(await controller.confirm(), null);
  await controller.confirm({ handsFree: true });
  assert.equal(snapshot.armed, false);
  assert.deepEqual(sent, ['SIM_GIRAR_IZQUIERDA']);
  await controller.stop();
});
