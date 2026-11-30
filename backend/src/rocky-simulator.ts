import {z} from 'zod'
import {digest} from './security.ts'
import {transaction} from './db.ts'
import {invalid,key} from './monitor.ts'
const reading=z.object({
 device_id:key,sensor_id:key,access_id:z.string().regex(/^\d{1,18}$/),event_id:z.uuid(),timestamp:z.iso.datetime(),
 source:z.literal('simulador'),variable:z.enum(['entradas','salidas','wifi_rssi','fps','temperatura','psram_libre','presencia','personas_detectadas','direccion','sensor_a','sensor_b']),value:z.int(),unit:z.string().max(20)
})
const batch=z.array(reading).min(1).max(64)
export function installRockySimulator(app,db,signal){
 app.post('/api/sensores/lecturas',async(req,res)=>{
  const token=req.headers.authorization
  if(!token?.startsWith('Bearer ')||token.length>300)throw invalid(401,'Token IoT requerido.')
  const readings=batch.parse(Array.isArray(req.body)?req.body:[req.body])
  const first=readings[0]
  const changes=await transaction(db,async client=>{
   const {rows:[node]}=await client.query(`SELECT d.id,d.acceso_id,a.activo,u.activa,u.smartaccess_demo,c.smartaccess,d.estado
    FROM public.dispositivos d JOIN public.accesos a ON a.id=d.acceso_id JOIN public.ubicaciones u ON u.id=a.ubicacion_id
    JOIN public.configuraciones_dispositivo c ON c.dispositivo_id=d.id WHERE d.codigo=$1 FOR UPDATE OF d,c`,[first.device_id])
   const config=node?.smartaccess
   if(!config?.token_hash||digest(token.slice(7))!==config.token_hash)throw invalid(401,'Token IoT invalido.')
   if(config.origen!=='simulador'||config.config?.enabled||config.http?.habilitado||!node.smartaccess_demo||
      !node.activo||!node.activa||node.estado.toLowerCase()==='mantenimiento')throw invalid(409,'El dispositivo no admite simulacion.')
   let accepted=0
   for(const row of readings){
    if(row.device_id!==first.device_id||row.sensor_id!==config.sensor_id||row.access_id!==node.acceso_id||
       Math.abs(Date.now()-Date.parse(row.timestamp))>7*86400000||Date.parse(row.timestamp)>Date.now()+120000)throw invalid(422,'Lectura simulada incompatible.')
    if(['entradas','salidas'].includes(row.variable)){
     if(row.unit!=='personas'||row.value<0||row.value>3)throw invalid(422,'Conteo fuera del rango.')
     if(!row.value)continue
     const saved=await client.query(`INSERT INTO public.eventos_conteo(dispositivo_id,evento_externo,direccion,cantidad,origen,ocurrido_en)
      VALUES($1,$2,$3,$4,'simulacion',$5) ON CONFLICT(evento_externo) DO NOTHING`,
      [node.id,row.event_id,row.variable==='entradas'?'entrada':'salida',row.value,row.timestamp])
     accepted+=saved.rowCount
    }else if(row.variable==='wifi_rssi'||row.variable==='fps'){
     const wifi=row.variable==='wifi_rssi'
     if(wifi?(row.unit!=='dBm'||row.value< -127||row.value>0):(row.unit!=='fps'||row.value<0||row.value>120))
      throw invalid(422,'Telemetria fuera del rango.')
     const saved=await client.query(`INSERT INTO public.telemetria_dispositivo(dispositivo_id,registrado_en,rssi_dbm,fps_real,smartaccess_evento)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(smartaccess_evento) DO NOTHING`,
      [node.id,row.timestamp,wifi?row.value:null,wifi?null:row.value,row.event_id])
     accepted+=saved.rowCount
    }
   }
   await client.query('UPDATE public.dispositivos SET ultima_conexion=now() WHERE id=$1',[node.id])
   return accepted
  })
  signal();res.json({ok:true,accepted:changes})
 })
}
