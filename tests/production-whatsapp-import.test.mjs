import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const frontend = new URL('../production/frontend/', import.meta.url);
const js = readFileSync(new URL('app.js', frontend), 'utf8');
const hub = readFileSync(new URL('go/index.html', frontend), 'utf8');
const code = js.slice(js.indexOf('const LABELS ='), js.indexOf('function openWhatsAppImporter'));
const parse = runInNewContext(code + '\nparseWa', { digits: value => String(value || '').replace(/\D/g,'') });
const link = new URL(hub.match(/class="hotspot hotspot-wa" href="([^"]+)"/)[1]);
const values = {
  Locale: 'Pizzeria Fittizia', 'Telefono locale': '+39 300 000 0001',
  'Indirizzo ritiro': 'Via Roma 12 Carpi', Cliente: 'Cliente Fittizia',
  'Telefono cliente': '+39 300 000 0002', 'Indirizzo consegna': 'Via Verdi 18 Soliera',
  Orario:'20:30', Mezzo:'Moto', Pagamento:'contanti', 'Somma da riscuotere':'28,00 €',
  Note:'Citofono B; il cliente ha indicato Consegna: ingresso laterale'
};
const fill = overrides => link.searchParams.get('text').split('\n').map(line => {
  const name = line.split(':')[0];
  return Object.hasOwn(values,name) ? name+': '+({...values,...overrides})[name] : line;
}).join('\n');

test('Il QR di produzione alimenta direttamente il parser del rider', () => {
  const d = parse(fill());
  assert.equal(d.restaurant,values.Locale);
  assert.equal(d.restaurantPhone,values['Telefono locale']);
  assert.equal(d.pickupAddress,values['Indirizzo ritiro']);
  assert.equal(d.customer,values.Cliente);
  assert.equal(d.phone,'393000000002');
  assert.equal(d.address,values['Indirizzo consegna']);
  assert.equal(d.readyTime,'20:30');
  assert.equal(d.vehicle,'moto');
  assert.equal(d.payment,'cash');
  assert.equal(d.orderTotal,28);
  assert.equal(d.notes,values.Note);
});
test('Un preventivo vecchio funziona anche con le etichette compatte del QR precedente', () => {
  const d = parse('Ciao Marcello, avrei bisogno di una consegna SOS.\nLocale/ritiro: Pizzeria Fittizia, Via Roma 12, Carpi\nDestinazione: Via Verdi 18 Soliera\nOrario: 20:30\nMezzo: Moto\nSomma da riscuotere: 28,00 €\nNote: Citofono B');
  assert.equal(d.restaurant,'Pizzeria Fittizia');
  assert.equal(d.pickupAddress,'Via Roma 12, Carpi');
  assert.equal(d.address,'Via Verdi 18 Soliera');
  assert.equal(d.payment,'cash');
  assert.equal(d.orderTotal,28);
});
test('I nomi con parole chiave e le etichette WhatsApp in grassetto restano leggibili', () => {
  const d = parse('*Locale:* Pizzeria Fittizia\r\n*Cliente*: Cliente Fittizia\r\n*Indirizzo consegna:* Via Verdi 18 Soliera');
  assert.equal(d.restaurant,'Pizzeria Fittizia');
  assert.equal(d.customer,'Cliente Fittizia');
  assert.equal(d.address,'Via Verdi 18 Soliera');
  assert.equal(d.payment,'');
  const inline = parse('Locale: Pizzeria Fittizia Indirizzo ritiro: Via Roma 12 Carpi Destinazione: Via Verdi 18 Soliera Pagamento: già pagato');
  assert.equal(inline.restaurant,'Pizzeria Fittizia');
  assert.equal(inline.address,'Via Verdi 18 Soliera');
  assert.equal(inline.payment,'paid');
});
test('Il testo libero continua a riconoscere destinatario e recapito', () => {
  const d = parse('Mario Rossi\n300 000 0002\nVia Verdi 18 Soliera\nMoto\n20:30');
  assert.equal(d.quickRecipient,true);
  assert.equal(d.customer,'Mario Rossi');
  assert.equal(d.phone,'3000000002');
  assert.equal(d.address,'Via Verdi 18 Soliera');
  assert.equal(d.vehicle,'moto');
  assert.equal(d.readyTime,'20:30');
});
test('Il pagamento non specificato oppure contraddittorio richiede conferma', () => {
  assert.equal(parse(fill({Pagamento:'', 'Somma da riscuotere':''})).payment,'');
  assert.equal(parse(fill({Pagamento:'già pagato'})).payment,'');
  assert.equal(parse(fill({Pagamento:'già pagato','Somma da riscuotere':'0'})).payment,'paid');
  assert.equal(parse(fill({'Somma da riscuotere':''})).payment,'cash');
  assert.match(js,/amountKnown=!!payment\.value&&\(payment\.value!=='cash'\|\|cash>0\)/);
  assert.match(js,/if\(!readyToQuote\|\|!fee\|\|!amountKnown\)/);
});

test('L’hub di produzione mantiene le destinazioni ufficiali dell’app e della vetrina', () => {
  assert.equal(link.hostname,'wa.me');
  assert.match(hub,/class="hotspot hotspot-app" href="https:\/\/app\.sosrider\.it\/\?hub=client"/);
  assert.match(hub,/class="hotspot hotspot-site" href="https:\/\/sosrider\.it\/"/);
});
