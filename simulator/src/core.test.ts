import test from 'node:test'
import assert from 'node:assert/strict'
import {account,directionFromIR,random,sample} from './core.ts'

const device={sensor_id:'CAM-001',device_id:'ESP32-001',access_id:'PUERTA-001'}

test('Secuencia bidireccional y lecturas coherentes de cámara e infrarrojo',()=>{
 const binary=values=>values.map(n=>({a:n>>1,b:n&1}))
 assert.equal(directionFromIR(binary([0,2,3,1,0])),1)
 assert.equal(directionFromIR(binary([0,1,3,2,0])),-1)
 assert.equal(directionFromIR(binary([0,1,0])),0)
 const ids=new Set()
 for(const profile of ['camera','infrared']){
  const rng=random('reproducible')
  for(let index=0;index<120;index++){
   const cycle=sample({...device,profile},rng,{maxPeople:3},'2026-11-18T13:00:00Z')
   const r=Object.fromEntries(cycle.readings.map(item=>[item.variable,item.value]))
   assert.ok(cycle.count>=0&&cycle.count<=3)
   assert.equal(r.presencia,Number(cycle.count>0))
   assert.equal(r.personas_detectadas,r.entradas+r.salidas)
   assert.equal(r.direccion,Math.sign(r.entradas-r.salidas))
   for(const reading of cycle.readings){assert.ok(!ids.has(reading.event_id));ids.add(reading.event_id)}
  }
 }
})

test('El contador limita salidas al aforo disponible',()=>{
 const totals={aforo:0,entradas:0,salidas:0}
 assert.equal(account(totals,-1,3),0)
 assert.equal(account(totals,1,2),2)
 assert.equal(account(totals,-1,3),2)
 assert.deepEqual(totals,{aforo:0,entradas:2,salidas:2})
})
