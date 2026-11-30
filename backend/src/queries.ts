
import {z} from 'zod'
import {channels} from './channels.ts'
import {key,invalid} from './monitor.ts'
export const zone='America/Cancun'
const date=z.iso.date()
export function filters(query, today=false,readings=false){
  const raw=z.object({edificio:key.optional(),acceso:key.optional(),dispositivo:key.optional(),sensor:key.optional(),ubicacion:z.string().trim().min(1).max(100).optional(),tipo:z.enum(['entrada','salida']).optional(),
    origen:z.enum(['fisico','simulador']).optional(),desde:date.optional(),hasta:date.optional(),buscar:z.string().max(100).optional()}).parse(query)
  if(raw.desde&&raw.hasta&&raw.desde>raw.hasta)throw invalid(400,'El inicio debe preceder al fin.')
  const values=[]
  const bind=v=>{values.push(v);return '$'+values.length}
  const clauses=[]
  for(const [field,column] of Object.entries({edificio:'edificio_id',acceso:'acceso_id',dispositivo:'dispositivo_id',origen:'origen'})){
    if(raw[field])clauses.push('e.'+column+'='+bind(raw[field]))
  }
  if(readings&&query.canal!==undefined)clauses.push('e.variable='+bind(z.enum(Object.keys(channels)).parse(query.canal)))
  if(raw.tipo) clauses.push(readings ? "e.variable="+bind(raw.tipo==='entrada'?'entradas':'salidas')+" AND e.valor>0" : "e.tipo="+bind(raw.tipo))
  if(raw.sensor) clauses.push(readings ? 'e.sensor_id='+bind(raw.sensor) : 'COALESCE((SELECT sensor_id FROM lecturas_sensores WHERE event_id=e.event_id),(SELECT sensor_id FROM dispositivos WHERE id=e.dispositivo_id))='+bind(raw.sensor))
  if(raw.ubicacion) clauses.push("strpos(lower((SELECT ubicacion FROM accesos WHERE id=e.acceso_id)),lower("+bind(raw.ubicacion)+"))>0")
  if(raw.desde) clauses.push(`e.fecha>= (${bind(raw.desde)}::date::timestamp AT TIME ZONE '${zone}')`)
  if(raw.hasta) clauses.push(`e.fecha< ((${bind(raw.hasta)}::date+1)::timestamp AT TIME ZONE '${zone}')`)
  if(today&&!raw.desde&&!raw.hasta) clauses.push(`(e.fecha AT TIME ZONE '${zone}')::date=(now() AT TIME ZONE '${zone}')::date`)
  if(raw.buscar) clauses.push("strpos(lower(concat_ws(' ',"+(readings?"e.sensor_id,e.variable,":"")+"e.event_id,e.acceso_id,e.dispositivo_id,e.tipo,e.origen,e.edificio_id,(SELECT nombre FROM edificios WHERE id=e.edificio_id),(SELECT nombre FROM accesos WHERE id=e.acceso_id),(SELECT nombre FROM dispositivos WHERE id=e.dispositivo_id))),lower("+bind(raw.buscar)+"))>0")
  return {raw,values,where:clauses.length?' WHERE '+clauses.join(' AND '):''}
}
const sums="COALESCE(sum(confirmado) FILTER(WHERE tipo='entrada'),0)::int AS entradas,COALESCE(sum(confirmado) FILTER(WHERE tipo='salida'),0)::int AS salidas"
export const devicesSql=`SELECT d.id,d.acceso_id,d.sensor_id,d.nombre,d.modelo,d.tipo,d.intervalo,d.origen,d.ultima_comunicacion,d.activo,a.edificio_id,
  d.ip_contador,d.monitoreo_http,d.contador_entradas,d.contador_salidas,
  d.vision->>'enabled'='true' AS vision_activa,
  CASE WHEN d.vision->>'enabled'='true' AND d.vision_contact>=now()-interval '6 seconds' THEN d.vision_aforo END AS vision_aforo,
  CASE WHEN d.vision->>'enabled'='true' THEN CASE WHEN d.ultima_comunicacion>=now()-interval '6 seconds' THEN 'conectado' ELSE 'sin_comunicacion' END WHEN d.ip_contador IS NULL THEN NULL WHEN NOT d.monitoreo_http OR NOT(d.activo AND a.activo AND b.activo) THEN 'pausado'
   WHEN d.error_contador AND d.ultima_comunicacion IS NOT NULL THEN 'desconectado'
   WHEN d.ultima_comunicacion IS NULL THEN 'sin_comunicacion'
   WHEN d.ultima_comunicacion < now()-interval '10 seconds' THEN 'desconectado' ELSE 'conectado' END AS estado_contador,
  d.activo AND a.activo AND b.activo AND (d.vision->>'enabled'='true' OR d.ip_contador IS NULL OR (d.monitoreo_http AND NOT d.error_contador)) AND COALESCE(d.ultima_comunicacion>=now()-GREATEST(10000,d.intervalo*8)*interval '1 millisecond',false) AS conectado,
  (SELECT count(*)::int FROM eventos_monitoreo e WHERE e.dispositivo_id=d.id) AS eventos
  FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id`
export async function history(db,query,all=false){
  const {where,values}=filters(query)
  const page=z.coerce.number().int().min(1).max(1000000).parse(query.pagina??1)
  const {rows:[{total}]}=await db.query('SELECT count(*)::int AS total FROM eventos_monitoreo e'+where,values)
  const sort=query.orden==='asc'?'ASC':'DESC'
  const sql='SELECT e.*,a.nombre AS acceso,b.nombre AS edificio FROM eventos_monitoreo e JOIN accesos a ON a.id=e.acceso_id JOIN edificios b ON b.id=e.edificio_id'+where+' ORDER BY e.fecha '+sort+',e.event_id '+sort
  const {rows}=await db.query(sql+(all?'':' LIMIT 20 OFFSET $'+(values.length+1)),all?values:[...values,(page-1)*20])
  return {rows,total,page}
}
export async function statistics(db,query,today=false){
  const {where,values}=filters(query,today)
  const grouping=async expression=>(await db.query(`SELECT ${expression} AS etiqueta,${sums} FROM eventos_monitoreo e${where} GROUP BY 1 ORDER BY 1`,values)).rows
  const [hours,days,weeks,months,access,occupancy,summary]=await Promise.all([
    grouping(`to_char(e.fecha AT TIME ZONE '${zone}','HH24:00')`),
    grouping(`to_char(e.fecha AT TIME ZONE '${zone}','YYYY-MM-DD')`),
    grouping(`to_char(e.fecha AT TIME ZONE '${zone}','IYYY-"S"IW')`),
    grouping(`to_char(e.fecha AT TIME ZONE '${zone}','YYYY-MM')`),
    db.query(`SELECT a.nombre AS etiqueta,e.acceso_id,${sums} FROM eventos_monitoreo e JOIN accesos a ON a.id=e.acceso_id${where} GROUP BY 1,2 ORDER BY sum(confirmado) DESC`,values),
    db.query(`SELECT b.nombre AS etiqueta,CASE WHEN EXISTS(SELECT 1 FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id WHERE a.edificio_id=b.id AND (d.ip_contador IS NOT NULL OR d.vision->>'enabled'='true')) THEN NULL ELSE b.aforo END AS aforo,b.capacidad FROM edificios b WHERE b.activo`+(query.origen?" AND b.demostrativo="+(query.origen==='simulador'):'')+(query.edificio?' AND b.id=$1':''),query.edificio?[query.edificio]:[]),
    db.query(`SELECT ${sums}, CASE WHEN count(*)=0 THEN 0 ELSE round(avg(aforo),1) END::float AS promedio,CASE WHEN count(*)=0 THEN 0 ELSE max(aforo) END::int AS maximo FROM eventos_monitoreo e${where}`,values)
  ])
  const byHour=Array.from({length:24},(_,i)=>{
    const etiqueta=String(i).padStart(2,'0')+':00'
    return hours.find(h=>h.etiqueta===etiqueta)??{etiqueta,entradas:0,salidas:0}
  })
  const peak=hours.reduce((best,h)=>!best||h.entradas+h.salidas>best.entradas+best.salidas?h:best,null)
  return {hours:byHour,days,weeks,months,access:access.rows,occupancy:occupancy.rows,summary:{...summary.rows[0],pico:peak?.etiqueta??null}}
}

