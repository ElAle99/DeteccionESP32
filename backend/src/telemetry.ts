import {z} from 'zod'
import {filters} from './queries.ts'

export async function telemetry(db,query,latest=false) {
  const {where,values} = filters(query,false,true)
  const page = z.coerce.number().int().min(1).max(1000000).parse(query.pagina??1)
  const source = ` FROM (SELECT l.event_id,l.dispositivo_id,l.acceso_id,l.variable,l.valor,l.unidad,l.fecha,l.origen,l.sensor_id,COALESCE(l.edificio_id,a.edificio_id) AS edificio_id,NULL::text AS tipo FROM lecturas_sensores l
    JOIN accesos a ON a.id=l.acceso_id) e
    JOIN edificios b ON b.id=e.edificio_id JOIN accesos a ON a.id=e.acceso_id${where}`
  const sort = 'e.fecha DESC,e.event_id DESC'
  const select = ' e.*, b.nombre AS edificio,a.nombre AS acceso'
  if (latest) {
    const {rows} = await db.query('SELECT DISTINCT ON (e.dispositivo_id,e.sensor_id,e.variable)'+select+
      source+' ORDER BY e.dispositivo_id,e.sensor_id,e.variable,'+sort,values)
    return {rows}
  }
  const {rows:[{total}]} = await db.query('SELECT count(*)::int AS total'+source,values)
  const {rows} = await db.query('SELECT'+select+source+' ORDER BY '+sort+' LIMIT 20 OFFSET $'+(values.length+1),[...values,(page-1)*20])
  return {rows,total,page}
}

