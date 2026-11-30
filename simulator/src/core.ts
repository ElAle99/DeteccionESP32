
import {createHash,randomUUID} from 'node:crypto'
type Direction = -1 | 0 | 1
type IRState = {a:number;b:number}
type Sensor = {sensor_id:string;device_id:string;access_id:string;profile:'camera'|'infrared'}
type Variable = 'presencia'|'personas_detectadas'|'entradas'|'salidas'|'direccion'|'sensor_a'|'sensor_b'|'fps'|'wifi_rssi'|'temperatura'|'psram_libre'
type Unit = 'booleano'|'personas'|'codigo'|'fps'|'dBm'|'°C'|'bytes'
type Totals = {aforo:number;entradas:number;salidas:number}

export function random(seed:string|number):()=>number {
  let state=createHash('sha256').update(String(seed)).digest().readUInt32LE() || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state>>>0)/4294967296
  }
}
export function directionFromIR(sequence:IRState[]):Direction {
  const states=sequence.map(({a,b})=>2*a+b).join('')
  return states==='02310' ? 1 : states==='01320' ? -1 : 0
}
const motion:Record<Direction,number[]> = {1:[0,2,3,1,0],'-1':[0,1,3,2,0],0:[0]}
export function sample(device:Sensor, rng:()=>number, config:{maxPeople:number}, timestamp:string, forceEntry=false) {
  const hour=Number(new Intl.DateTimeFormat('es-MX',{hour:'2-digit',hourCycle:'h23',timeZone:'America/Cancun'}).format(new Date(timestamp)))
  const busy=(hour>=7 && hour<=9)||(hour>=12&&hour<=14)
  const proposed=forceEntry?1:rng()<(busy?.72:.24)?(rng()<(hour<13?.72:.43)?1:-1):0
  const sequence=device.profile==='infrared'?motion[proposed].map(state=>({a:state>>1,b:state&1})):undefined
  const direction=sequence?directionFromIR(sequence):proposed
  const count=direction?(sequence?1:1+Math.floor(rng()*config.maxPeople)):0
  const {sensor_id,device_id,access_id}=device
  const payload={sensor_id,device_id,access_id,timestamp,source:'simulador'}
  const fields:[Variable,number,Unit][]=[['presencia',Number(count>0),'booleano'],['personas_detectadas',count,'personas'],['entradas',direction===1?count:0,'personas'],['salidas',direction===-1?count:0,'personas'],['direccion',direction,'codigo']]
  // Usa una secuencia independiente para conservar los movimientos existentes.
  const metrics = random(timestamp+':'+device_id)
  fields.push(['wifi_rssi',-42-Math.floor(metrics()*40),'dBm'])
  if(device.profile==='camera')fields.push(
    ['fps',18+Math.floor(metrics()*13),'fps'],['temperatura',42+Math.floor(metrics()*39),'°C'],
    ['psram_libre',3200000+Math.floor(metrics()*800000),'bytes']
  )
  sequence?.forEach(({a,b})=>fields.push(['sensor_a',a,'booleano'],['sensor_b',b,'booleano']))
  return {direction,count,readings:fields.map(([variable,value,unit])=>({...payload,variable,value,unit,event_id:randomUUID()}))}
}
export function account(state:Totals,direction:Direction,count:number) {
  const confirmed=direction===-1?Math.min(state.aforo,count):count
  if(direction===1) state.entradas+=confirmed
  if(direction===-1) state.salidas+=confirmed
  state.aforo+=direction*confirmed
  return confirmed
}

