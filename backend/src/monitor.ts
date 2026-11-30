
import {z} from 'zod'
import {transaction} from './db.ts'
import {channels} from './channels.ts'
import {digest} from './security.ts'
export const invalid=(status:number,message:string)=>Object.assign(new Error(message),{status})
export const key=z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const reading=z.object({
  sensor_id:key,device_id:key,access_id:key,event_id:z.uuid(),timestamp:z.iso.datetime({offset:true}),
  source:z.enum(['fisico','simulador']),variable:z.enum(['presencia','personas_detectadas','entradas','salidas','direccion','sensor_a','sensor_b','fps','wifi_rssi','temperatura','psram_libre']),value:z.int(),unit:z.string()
}).strict().refine(r=>{
  if(Date.parse(r.timestamp)>Date.now()+120000)return false
  const channel=channels[r.variable]
  if(channel)return r.unit===channel.unit&&r.value>=channel.min&&r.value<=channel.max
  if(r.variable==='direccion')return r.unit==='codigo'&&r.value>=-1&&r.value<=1
  if(['presencia','sensor_a','sensor_b'].includes(r.variable))return r.unit==='booleano'&&[0,1].includes(r.value)
  return r.unit==='personas'&&r.value>=0&&r.value<=3
},'Unidad, rango o fecha inválidos')
export async function condition(db,clave,active,importance,message){
  if(active) return db.query('INSERT INTO alertas(clave,importancia,mensaje) VALUES ($1,$2,$3) ON CONFLICT (clave) WHERE resuelta IS NULL DO NOTHING',[clave,importance,message])
  return db.query('UPDATE alertas SET resuelta=now() WHERE clave=$1 AND resuelta IS NULL',[clave])
}
export async function capacity(db,b){
  await condition(db,'capacidad:'+b.id,b.activo&&b.aforo>=b.capacidad,'Crítica',b.nombre+' alcanzó su capacidad máxima.')
  await condition(db,'ocupacion:'+b.id,b.activo&&b.aforo/b.capacidad>=.8&&b.aforo<b.capacidad,'Advertencia',b.nombre+' alcanzó el 80 % de ocupación.')
}
export async function deviceConditions(db) {
  const {rows}=await db.query(`SELECT d.id,d.nombre,(d.activo AND a.activo AND b.activo) AS activo,d.ultima_comunicacion,
    (d.ip_contador IS NULL OR d.monitoreo_http) AND COALESCE(d.ultima_comunicacion,d.registrado)<now()-GREATEST(5000,d.intervalo*4)*interval '1 millisecond' AS sin_datos,
    (d.ip_contador IS NULL OR d.monitoreo_http) AND (d.error_contador OR COALESCE(d.ultima_comunicacion,d.registrado)<now()-GREATEST(10000,d.intervalo*8)*interval '1 millisecond') AS desconectado
    FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id`)
  let changed=false
  for(const d of rows){
    const loss=await condition(db,'conexion:'+d.id,d.activo&&d.desconectado,'Crítica',d.nombre+' perdió la conexión.')
    const silence=await condition(db,'silencio:'+d.id,d.activo&&d.sin_datos,'Advertencia',d.nombre+' dejó de enviar información.')
    changed ||= Boolean(loss.rowCount||silence.rowCount)
  }
  return changed
}
export async function ingest(db,body,authorization,movementOnly=false){
  const list=Array.isArray(body)?body:[body]
  const id=key.safeParse(list[0]?.device_id)
  if(!id.success||!authorization?.startsWith('Bearer ')||authorization.length>512) throw invalid(401,'Credencial IoT requerida.')
  const token=digest(authorization.slice(7))
  const {rows:[registered]}=await db.query('SELECT id FROM dispositivos WHERE id=$1 AND token_hash=$2',[id.data,token])
  if(!registered) throw invalid(401,'Credencial IoT inválida.')
  const parsed=z.array(reading).min(1).max(64).safeParse(list)
  if(!parsed.success||list.some(r=>r.device_id!==id.data||(movementOnly&&!['entradas','salidas'].includes(r.variable)))){
    await condition(db,'lectura:'+id.data,true,'Advertencia','Se recibieron datos inválidos de '+id.data+'.')
    throw invalid(422,'Lecturas inválidas.')
  }
  const result=await transaction(db,async client=>{
    const {rows:[d]}=await client.query(`SELECT d.*,a.activo AS acceso_activo,b.activo AS edificio_activo,b.id AS edificio_id
      FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id
      WHERE d.id=$1 AND d.token_hash=$2 FOR UPDATE OF d,a,b`,[id.data,token])
    if(!d?.activo||!d.acceso_activo||!d.edificio_activo) throw invalid(403,'Dispositivo o acceso desactivado.')
    const {rows:[building]}=await client.query('SELECT * FROM edificios WHERE id=$1',[d.edificio_id])
    if(d.vision?.enabled||d.ip_contador)throw invalid(409,'Este dispositivo usa consulta HTTP.')
    if(d.origen==='simulador'&&(await client.query("SELECT 1 FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id WHERE d.origen='fisico' AND (d.monitoreo_http OR d.vision->>'enabled'='true') AND d.activo AND a.activo AND b.activo LIMIT 1")).rows.length)
      throw invalid(423,'Simulador suspendido mientras el monitoreo físico está activo.')
    if(list.some(r=>r.sensor_id!==d.sensor_id||r.access_id!==d.acceso_id||r.source!==d.origen)||
      (d.origen==='simulador')!==building.demostrativo)
      throw invalid(422,'La lectura no coincide con el dispositivo o con el origen del edificio.')
    const events=[]
    let accepted=0
    for(const r of parsed.data){
      const saved=await client.query(`INSERT INTO lecturas_sensores(event_id,dispositivo_id,acceso_id,variable,valor,unidad,fecha,origen,sensor_id,edificio_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,[r.event_id,d.id,d.acceso_id,r.variable,r.value,r.unit,r.timestamp,r.source,r.sensor_id,building.id])
      if(!saved.rowCount) continue
      accepted++
      if(!r.value||!['entradas','salidas'].includes(r.variable))continue
      const enter=r.variable==='entradas'
      const priorToCalibration=building.aforo_calibrado_en&&Date.parse(r.timestamp)<=new Date(building.aforo_calibrado_en).getTime()
      const count=priorToCalibration?0:enter?r.value:Math.min(r.value,building.aforo)
      building.aforo+=enter?count:-count
      const {rows:[event]}=await client.query(`INSERT INTO eventos_monitoreo(event_id,dispositivo_id,acceso_id,edificio_id,tipo,cantidad,confirmado,aforo,fecha,origen) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[r.event_id,d.id,d.acceso_id,building.id,enter?'entrada':'salida',r.value,count,building.aforo,r.timestamp,r.source])
      events.push(event)
    }
    if(events.length){
      await client.query('UPDATE edificios SET aforo=$1 WHERE id=$2',[building.aforo,building.id])
      await capacity(client,building)
    }
    for(const [variable,threshold,importance,message] of [
      ['temperatura', value=>value>=75,'Crítica','reportó temperatura elevada.'],
      ['wifi_rssi', value=>value<=-75,'Advertencia','reportó señal Wi-Fi deficiente.']
    ]){
      if(!parsed.data.some(r=>r.variable===variable))continue
      const {rows:[latest]}=await client.query('SELECT valor FROM lecturas_sensores WHERE dispositivo_id=$1 AND variable=$2 ORDER BY fecha DESC,event_id DESC LIMIT 1',[d.id,variable])
      if(latest)await condition(client,variable+':'+d.id,threshold(latest.valor),importance,d.nombre+' '+message)
    }
    await client.query('UPDATE dispositivos SET ultima_comunicacion=now() WHERE id=$1',[d.id])
    for(const name of ['lectura','conexion','silencio']){
      const resolved=await condition(client,name+':'+d.id,false,'','')
      if(name==='conexion'&&resolved.rowCount&&d.ultima_comunicacion)
        await client.query("INSERT INTO alertas(clave,importancia,mensaje,resuelta) VALUES ($1,'Informativa',$2,now())",
          ['reconexion:'+d.id,d.nombre+' se reconectó.'])
    }
    return {accepted,duplicates:list.length-accepted,events,aforo:building.aforo}
  }).catch(async error=>{
    if(error.status===422)await condition(db,'lectura:'+id.data,true,'Advertencia',error.message)
    throw error
  })
  return result
}

