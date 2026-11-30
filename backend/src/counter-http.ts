import {request} from 'node:http'
import {isIPv4} from 'node:net'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {transaction} from './db.ts'
import {condition,invalid} from './monitor.ts'

const allowed = new Set((process.env.SMARTACCESS_COUNTER_IPS ?? '172.16.1.81').split(',').map(ip=>ip.trim()))
export const address = z.string().trim().refine(ip=>isIPv4(ip)&&allowed.has(ip))
const counters = z.object({entradas:z.int().min(0).max(2147483647),salidas:z.int().min(0).max(2147483647),heap:z.int().min(0).max(2147483647).optional(),rssi:z.int().min(-127).max(0).optional()})

function readDevice(ip,path,mediaType,limit,binary=false){
 if(!address.safeParse(ip).success)throw invalid(400,'IP no permitida para el contador.')
 return new Promise((resolve,reject)=>{
  const req=request({hostname:ip,port:80,path,method:'GET',signal:AbortSignal.timeout(4500)},res=>{
   if(res.statusCode!==200||res.headers['content-type']?.split(';')[0].trim().toLowerCase()!==mediaType){
    res.destroy()
    reject(Error('Respuesta HTTP incompatible'))
    return
   }
   const chunks=[]
   let bytes=0
   res.on('error',reject)
   res.on('data',chunk=>{
    bytes+=chunk.length
    if(bytes>limit)res.destroy(Error('Respuesta demasiado extensa'))
    else chunks.push(chunk)
   })
   res.on('end',()=>resolve(binary?Buffer.concat(chunks):Buffer.concat(chunks).toString('utf8')))
  })
  req.on('error',reject)
  req.end()
 })
}

export async function readCounter(ip){
 return counters.parse(JSON.parse(await readDevice(ip,'/datos','application/json',1024)))
}

export async function probeFrame(ip){
 const page=await readDevice(ip,'/frame','image/jpeg',2_000_000,true)
 if(page[0]!==255||page[1]!==216||page.at(-2)!==255||page.at(-1)!==217)throw invalid(424,'JPEG inválido.')
 return {bytes:page.length}
}

async function readRssi(ip){
 const page=await readDevice(ip,'/','text/html',16384)
 const match=page.match(/Wi-Fi:\s*(-?\d{1,3})\s*dBm/i)
 if(!match)return undefined
 const value=Number(match[1])
 return value>=-127&&value<0?value:undefined
}

export async function pollCounter(db,registration,read=readCounter){
 const observed=new Date()
 let sample
 try{sample=await read(registration.ip_contador)}catch{}
 return transaction(db,async client=>{
  const {rows:[d]}=await client.query(`SELECT d.*,a.edificio_id,a.activo AS acceso_activo,b.activo AS edificio_activo
   FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id
   WHERE d.id=$1 FOR UPDATE OF d`,[registration.id])
  if(!d?.monitoreo_http||!d.activo||!d.acceso_activo||!d.edificio_activo||d.origen!=='fisico'||
     d.revision_contador!==registration.revision_contador||d.ip_contador!==registration.ip_contador||
     (d.intento_contador&&observed<=new Date(d.intento_contador)))return false
  if(!sample){
   await client.query('UPDATE dispositivos SET intento_contador=$2,error_contador=true WHERE id=$1',[d.id,observed])
   return !d.error_contador
  }
  const baseline=d.contador_entradas===null||d.contador_salidas===null
  const reset=!baseline&&(sample.entradas<d.contador_entradas||sample.salidas<d.contador_salidas)
  const changed=baseline||reset||sample.entradas!==d.contador_entradas||sample.salidas!==d.contador_salidas
  await client.query(`UPDATE dispositivos SET contador_entradas=$2,contador_salidas=$3,intento_contador=$4,
   error_contador=false,ultima_comunicacion=$4 WHERE id=$1`,[d.id,sample.entradas,sample.salidas,observed])
  if(d.error_contador&&d.ultima_comunicacion){
   await condition(client,'conexion:'+d.id,false,'','')
   await condition(client,'silencio:'+d.id,false,'','')
   await client.query("INSERT INTO alertas(clave,importancia,mensaje,resuelta) VALUES ($1,'Informativa',$2,now())",['reconexion:'+d.id,d.nombre+' se reconectó.'])
  }
  if(reset)await client.query("INSERT INTO auditoria(accion) VALUES ($1)",['El contador HTTP '+d.id+' disminuyó. Se estableció una nueva referencia.'])
  if(changed)for(const [field,type,previous] of [['entradas','entrada',d.contador_entradas],['salidas','salida',d.contador_salidas]]){
   const id=randomUUID()
   await client.query(`INSERT INTO lecturas_sensores
    (event_id,dispositivo_id,acceso_id,variable,valor,unidad,fecha,origen,sensor_id,edificio_id)
    VALUES ($1,$2,$3,$4,$5,'personas',$6,'fisico',$7,$8)`,
    [id,d.id,d.acceso_id,'contador_'+field,sample[field],observed,d.sensor_id,d.edificio_id])
   const delta=sample[field]-previous
   if(!baseline&&!reset&&delta>0)await client.query(`INSERT INTO eventos_monitoreo
    (event_id,dispositivo_id,acceso_id,edificio_id,tipo,cantidad,confirmado,aforo,fecha,origen)
    VALUES ($1,$2,$3,$4,$5,$6,$6,NULL,$7,'fisico')`,[id,d.id,d.acceso_id,d.edificio_id,type,delta,observed])
  }
  if(sample.heap!==undefined)await client.query(`INSERT INTO lecturas_sensores
    (event_id,dispositivo_id,acceso_id,variable,valor,unidad,fecha,origen,sensor_id,edificio_id)
    VALUES ($1,$2,$3,'heap_reportado',$4,'bytes',$5,'fisico',$6,$7)`,
    [randomUUID(),d.id,d.acceso_id,sample.heap,observed,d.sensor_id,d.edificio_id])
  if(sample.rssi!==undefined){
   await client.query(`INSERT INTO lecturas_sensores
    (event_id,dispositivo_id,acceso_id,variable,valor,unidad,fecha,origen,sensor_id,edificio_id)
    VALUES ($1,$2,$3,'wifi_rssi',$4,'dBm',$5,'fisico',$6,$7)`,
    [randomUUID(),d.id,d.acceso_id,sample.rssi,observed,d.sensor_id,d.edificio_id])
   await condition(client,'wifi_rssi:'+d.id,sample.rssi<=-75,'Advertencia',d.nombre+' reportó señal Wi-Fi deficiente.')
  }
  return true
 })
}

export function watchCounters(db,signal,read=readCounter){
 let running=false
 const nextRssi=new Map()
 const timer=setInterval(async()=>{
  if(running)return
  running=true
  try{
   const {rows}=await db.query(`SELECT d.id,d.ip_contador,d.revision_contador FROM dispositivos d
    JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id
    WHERE d.origen='fisico' AND d.monitoreo_http AND d.activo AND a.activo AND b.activo AND d.ip_contador IS NOT NULL
    AND (d.intento_contador IS NULL OR d.intento_contador<=now()-interval '1 second')`)
   const outcomes=await Promise.allSettled(rows.map(row=>pollCounter(db,row,async ip=>{
    if(read!==readCounter||Date.now()<(nextRssi.get(ip)??0))return read(ip)
    nextRssi.set(ip,Date.now()+10000)
    const sample=await read(ip)
    if(sample.rssi!==undefined)return sample
    return {...sample,rssi:await readRssi(ip).catch(()=>undefined)}
   })))
   if(outcomes.some(item=>item.status==='fulfilled'&&item.value))signal()
   if(outcomes.some(item=>item.status==='rejected'))console.error('No se pudo guardar una lectura HTTP.')
  }catch(error){console.error('Supervisión HTTP:',error.code??error.name)}
  finally{running=false}
 },1000)
 timer.unref()
 return ()=>clearInterval(timer)
}
