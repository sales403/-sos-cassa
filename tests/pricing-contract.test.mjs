import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const app=readFileSync(new URL('../production/frontend/app.js',import.meta.url),'utf8');
const api=readFileSync(new URL('../production/backend/worker.js',import.meta.url),'utf8');
const guard=app.slice(app.indexOf('async function requireCurrentPricingBackend()'),app.indexOf('function vehicleLabel('));
const run=status=>new Function('fetchJson','apiBase',guard+'\nreturn requireCurrentPricingBackend')(async()=>status,()=> 'https://example.invalid')();
test('compatible pricing independent of software version',async()=>{await run({ok:true,version:'future-release',pricingVersion:'sos-4band-20261118'});assert.match(api,/pricingVersion: 'sos-4band-20261118'/)});
test('missing or incompatible tariff blocked',async()=>{for(const s of [{ok:true,version:'11.4.1-pricing-4band-staging'},{ok:true,pricingVersion:'wrong'},{ok:false,pricingVersion:'sos-4band-20261118'}])await assert.rejects(run(s));});
