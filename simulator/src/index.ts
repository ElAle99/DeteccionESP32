import {readFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {sample,random,account} from './core.ts'

type Device = {device_id:string;sensor_id:string;access_id:string;building:string;profile:'camera'|'infrared';interval?:number;maxPeople?:number;tokenEnv?:string}
type Config = {interval:number;maxPeople:number;seed:string|null;disconnectEvery:number;disconnectTicks:number;overflowEvery:number;maxPending:number;devices:Device[]}
type Batch = ReturnType<typeof sample>['readings']
type Totals = {aforo:number;entradas:number;salidas:number}
const {values}=parseArgs({options:{config:{type:'string'},connected:{type:'boolean'},json:{type:'boolean'},url:{type:'string'},ticks:{type:'string'}}})
const config:Config=JSON.parse(await readFile(values.config??new URL('../config/default.json',import.meta.url),'utf8'))
const limit=values.ticks===undefined?Infinity:Number(values.ticks)
const validInterval=(n:number)=>[500,1000,2000].includes(n)
const validPeople=(n:number)=>[1,2,3].includes(n)
if(!validInterval(config.interval)||!validPeople(config.maxPeople)||!Array.isArray(config.devices)||!config.devices.length||
 new Set(config.devices.map(d=>d.device_id)).size!==config.devices.length||
 config.devices.some(d=>!['camera','infrared'].includes(d.profile)||!validInterval(d.interval??config.interval)||!validPeople(d.maxPeople??config.maxPeople)||
 ![d.device_id,d.sensor_id,d.access_id,d.building].every(id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(id)))||
 ![config.disconnectEvery,config.disconnectTicks,config.overflowEvery,config.maxPending].every(n=>Number.isSafeInteger(n)&&n>0)||
 config.disconnectTicks>=config.disconnectEvery||(limit!==Infinity&&(!Number.isSafeInteger(limit)||limit<1)))throw new Error('Configuración del simulador inválida.')

const url=(values.url||process.env.SMARTACCESS_API||'http://127.0.0.1:3001').replace(/\/$/,'')
const seed=config.seed??randomUUID()
const devices=config.devices.map(device=>({
 ...device,interval:device.interval??config.interval,maxPeople:device.maxPeople??config.maxPeople,
 token:device.tokenEnv?process.env[device.tokenEnv]:process.env.IOT_DEMO_TOKEN&&process.env.IOT_DEMO_TOKEN+':'+device.device_id.split('-').at(-1)
}))
if(values.connected&&devices.some(d=>!d.token))throw new Error('Faltan credenciales IoT.')
const totals=new Map<string,Totals>(devices.map(d=>[d.building,{entradas:0,salidas:0,aforo:0}]))
const out=(message:string)=>{if(!values.json)console.log(message)}
const controller=new AbortController()
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>controller.abort())
out('SmartAccess · Simulador de sensores · semilla '+seed)

async function deliver(device:typeof devices[number],pending:Batch[]){
 while(pending.length&&!controller.signal.aborted){
  try{
   const response=await fetch(url+'/api/sensores/lecturas',{method:'POST',headers:{authorization:'Bearer '+device.token,'content-type':'application/json'},body:JSON.stringify(pending[0]),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(1500)])})
   await response.arrayBuffer()
   if(response.ok){pending.shift();continue}
   if(response.status===423){console.error('Simulador detenido por monitoreo físico.');controller.abort();return}
   console.error(device.device_id+' · HTTP '+response.status)
   if(response.status>=400&&response.status<500&&response.status!==429){pending.shift();process.exitCode=1;continue}
  }catch(error){if(!controller.signal.aborted)console.error(device.device_id+' · '+(error as Error).message)}
  return
 }
}

async function runDevice(device:typeof devices[number],index:number){
 const pending:Batch[]=[]
 const rng=random(seed+':'+device.device_id)
 let offline=false
 let sender:Promise<void>|undefined
 const first=performance.now()
 for(let tick=1;tick<=limit&&!controller.signal.aborted;tick++){
  await sleep(Math.max(0,first+tick*device.interval-performance.now()),undefined,{signal:controller.signal})
  const phase=tick+index*11
  const disconnect=phase>=config.disconnectEvery&&phase%config.disconnectEvery<config.disconnectTicks
  if(disconnect!==offline)out(device.device_id+' · '+(disconnect?'DESCONECTADO':'RECONECTADO'))
  offline=disconnect
  if(offline)continue
  const timestamp=new Date().toISOString()
  const force=tick>=config.overflowEvery&&tick%config.overflowEvery<Math.min(50,Math.floor(config.overflowEvery/2))
  const cycle=sample(device,rng,device,timestamp,force)
  cycle.readings.forEach(row=>console.log(JSON.stringify(row)))
  const state=totals.get(device.building)!
  account(state,cycle.direction,cycle.count)
  if(tick%10===0)out(device.building+' · Aforo simulado local: '+state.aforo)
  if(values.connected){
   if(pending.length>=config.maxPending){console.error(device.device_id+' · cola llena, lectura descartada');process.exitCode=1}
   else pending.push(cycle.readings)
   sender??=deliver(device,pending).finally(()=>{sender=undefined})
  }
 }
 await sender
 if(!offline&&pending.length)await deliver(device,pending)
 if(pending.length&&!controller.signal.aborted){console.error(device.device_id+' · quedaron lotes sin entregar');process.exitCode=1}
}
try{await Promise.all(devices.map(runDevice))}
catch(error){if(!controller.signal.aborted)throw error}
for(const [id,state] of totals)out(id+' · Entradas: '+state.entradas+' · Salidas: '+state.salidas+' · Aforo: '+state.aforo)
