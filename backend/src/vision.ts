import express from 'express'
import {randomUUID,timingSafeEqual} from 'node:crypto'
import {z} from 'zod'
import {transaction} from './db.ts'
import {address,probeFrame} from './counter-http.ts'
import {invalid,key} from './monitor.ts'

const coordinate=z.number().min(0).max(1)
const config=z.object({
 ip:address,enabled:z.boolean(),a:z.tuple([coordinate,coordinate]),b:z.tuple([coordinate,coordinate]),
 reverse:z.boolean(),motion:z.number().min(.005).max(.2).default(.025),roi:z.tuple([coordinate,coordinate,coordinate,coordinate]).default([0,0,1,1]),confidence:z.number().min(.15).max(.95),fps:z.int().min(1).max(20),
 size:z.union([z.literal(320),z.literal(480),z.literal(640)]),objects:z.boolean(),
 occupancy:z.int().min(0).max(1000000).optional(),reason:z.string().trim().min(10).max(400).optional()
}).refine(c=>c.roi[0]<c.roi[2]&&c.roi[1]<c.roi[3]&&Math.hypot(c.b[0]-c.a[0],c.b[1]-c.a[1])>=.15&&((c.occupancy===undefined)===(c.reason===undefined)))
const crossing=z.object({id:z.uuid(),at:z.iso.datetime(),direction:z.enum(['entrada','salida']),confidence:coordinate,track:z.uuid()})
const update=z.object({generation:z.uuid(),runner:z.uuid(),motion:z.boolean().default(false),state:z.enum(['connecting','connected','offline','error']),
 fps:z.number().min(0).max(240),processing:z.number().min(0).max(240),latency:z.number().min(0).max(60000),
 gpu:z.number().min(0).max(100).nullable(),engine:z.string().max(80),visible:z.int().min(0).max(300),
 detections:z.array(z.object({label:z.string().max(60),confidence:coordinate})).max(30),
 events:z.array(crossing).max(128),raw:z.string().max(600000).regex(/^[A-Za-z0-9+/]*={0,2}$/).optional(),jpeg:z.string().max(600000).regex(/^[A-Za-z0-9+/]*={0,2}$/).optional()})
const active=`d.vision->>'enabled'='true' AND d.activo AND a.activo AND b.activo AND d.origen='fisico'`

export function createVision(db,signal){
 const memory=new Map()
 let workerContact=0
 const secret=process.env.SMARTACCESS_VISION_TOKEN
 function worker(req,_,next){
  const supplied=Buffer.from(req.headers.authorization??'')
  const expected=Buffer.from('Bearer '+secret)
  if(!secret||secret.length<32||supplied.length!==expected.length||!timingSafeEqual(supplied,expected))return next(invalid(401,'Servicio de visión no autorizado.'))
  workerContact=Date.now()
  next()
 }
 function internal(app){
  app.get('/api/vision-worker/config',worker,async(_,res)=>{
   const {rows}=await db.query(`SELECT d.id,d.vision AS config FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id
    JOIN edificios b ON b.id=a.edificio_id WHERE ${active} ORDER BY d.id`)
   res.json(rows)
  })
  app.post('/api/vision-worker/:id/state',worker,express.json({limit:'1250kb'}),async(req,res)=>{
   const id=key.parse(req.params.id)
   const {events,jpeg,raw,...state}=update.parse(req.body)
   const decode=value=>{
    if(!value)return null
    const frame=Buffer.from(value,'base64')
    if(frame[0]!==255||frame[1]!==216||frame.at(-2)!==255||frame.at(-1)!==217)throw invalid(400,'Fotograma JPEG inválido.')
    return frame
   }
   const frame=decode(jpeg)
   const original=decode(raw)
   await transaction(db,async client=>{
    const {rows:[d]}=await client.query(`SELECT d.*,a.edificio_id FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id
     JOIN edificios b ON b.id=a.edificio_id WHERE d.id=$1 AND ${active} FOR UPDATE OF d`,[id])
    if(!d||d.vision.generation!==state.generation)throw invalid(409,'La configuración de visión cambió.')
    if(d.vision_run&&d.vision_run!==state.runner&&Date.now()-new Date(d.vision_contact).getTime()<6000)
     throw invalid(409,'Ya existe un procesador activo.')
    const gap=d.vision_contact&&Date.now()-new Date(d.vision_contact).getTime()>6000
    const interrupted=(d.vision_run&&d.vision_run!==state.runner)||gap||['offline','error'].includes(state.state)
    let occupancy=interrupted?null:d.vision_aforo
    for(const event of events){
     if(Date.parse(event.at)>Date.now()+120000||Date.parse(event.at)<Date.now()-7*86400000)throw invalid(422,'Fecha de detección fuera de rango.')
     const delta=event.direction==='entrada'?1:-1
     const estimated=occupancy===null||occupancy+delta<0?null:occupancy+delta
     const saved=await client.query(`INSERT INTO eventos_monitoreo
      (event_id,dispositivo_id,acceso_id,edificio_id,tipo,cantidad,confirmado,aforo,fecha,origen,vision)
      VALUES ($1,$2,$3,$4,$5,1,1,$6,$7,'fisico',$8) ON CONFLICT DO NOTHING`,
      [event.id,id,d.acceso_id,d.edificio_id,event.direction,estimated,event.at,JSON.stringify({origen:'vision',clase:'persona',confianza:event.confidence,seguimiento:event.track})])
     if(saved.rowCount)occupancy=estimated
    }
    await client.query(`UPDATE dispositivos SET vision_aforo=$2,vision_run=$4,vision_contact=now(),
     ultima_comunicacion=CASE WHEN $3 THEN now() ELSE ultima_comunicacion END WHERE id=$1`,[id,occupancy,state.state==='connected',state.runner])
   })
   const previous=memory.get(id)
   memory.set(id,{...state,at:Date.now(),jpeg:frame??(previous?.generation===state.generation?previous.jpeg:null),raw:original??(previous?.generation===state.generation?previous.raw:null)})
   if(events.length||previous?.state!==state.state)signal()
   res.json({ok:true})
  })
 }
 function publicRoutes(app,guard){
  app.get('/api/vision/:id/eventos',guard('vision'),async(req,res)=>{
   const id=key.parse(req.params.id)
   const {rows}=await db.query('SELECT event_id,tipo,fecha,vision FROM eventos_monitoreo WHERE dispositivo_id=$1 AND vision IS NOT NULL ORDER BY fecha DESC,event_id DESC LIMIT 10',[id])
   res.json(rows)
  })
  app.get('/api/vision/status',guard('vision'),async(_,res)=>{
   await db.query('SELECT 1')
   res.json({servidor:true,postgresql:true,procesador:Date.now()-workerContact<8000})
  })
  app.post('/api/vision/probe',guard('vision',true),async(req,res)=>{
   if(req.user.rol_id!=='administrador')throw invalid(403,'Se requiere autorización administrativa.')
   const ip=address.parse(req.body?.ip)
   const start=Date.now()
   const result=await probeFrame(ip).catch(()=>null)
   await db.query('INSERT INTO auditoria(usuario_id,accion) VALUES ($1,$2)',[req.user.id,'Prueba JPEG '+ip+(result?' correcta':' fallida')])
   if(!result)throw invalid(424,'El servidor no pudo leer /frame de la cámara.')
   res.json({...result,latencia:Date.now()-start})
  })
  app.post('/api/vision/:id/reinicio',guard('vision',true),async(req,res)=>{
   if(req.user.rol_id!=='administrador')throw invalid(403,'Se requiere autorización administrativa.')
   const id=key.parse(req.params.id)
   const generation=randomUUID()
   await transaction(db,async client=>{
    const result=await client.query(`UPDATE dispositivos SET vision=jsonb_set(vision,'{generation}',to_jsonb($2::text)),
     vision_run=NULL,vision_contact=NULL,vision_aforo=NULL WHERE id=$1 AND vision->>'enabled'='true'`,[id,generation])
    if(!result.rowCount)throw invalid(409,'Visión no está activa en ese dispositivo.')
    await client.query('INSERT INTO auditoria(usuario_id,accion) VALUES ($1,$2)',[req.user.id,'Solicitó reiniciar procesamiento de '+id])
   })
   memory.delete(id)
   signal()
   res.status(202).json({estado:'pendiente',generation})
  })
  app.get('/api/vision',guard('vision'),async(_,res)=>{
   const {rows}=await db.query(`SELECT d.id,d.nombre,d.ip_contador,d.vision AS config,(${active}) AS available,CASE WHEN vision_contact>=now()-interval '6 seconds' THEN vision_aforo END AS aforo,
    (SELECT count(*)::int FROM eventos_monitoreo e WHERE e.dispositivo_id=d.id AND e.vision IS NOT NULL AND e.tipo='entrada') AS entradas,
    (SELECT count(*)::int FROM eventos_monitoreo e WHERE e.dispositivo_id=d.id AND e.vision IS NOT NULL AND e.tipo='salida') AS salidas
    FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id WHERE d.origen='fisico' ORDER BY d.nombre`)
   res.json(rows.map(row=>{
    const current=memory.get(row.id)
    const status=row.available&&current?.generation===row.config.generation?current:null
    const {jpeg,raw,...metrics}=status??{}
    return {...row,metrics:{...metrics,state:!row.available?'stopped':!status||Date.now()-status.at>6000?'offline':status.state},frame:Boolean(jpeg)}
   }))
  })
  app.get('/api/vision/:id/frame',guard('vision'),async(req,res)=>{
   const id=key.parse(req.params.id)
   const {rows:[d]}=await db.query(`SELECT d.vision FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id WHERE d.id=$1 AND ${active}`,[id])
   const state=memory.get(id)
   if(!d?.vision?.enabled||!state?.jpeg||d.vision.generation!==state.generation)return res.sendStatus(404)
   const frame=req.query.tipo==='original'?state.raw:state.jpeg
   if(!frame)return res.sendStatus(404)
   res.type('jpeg').send(frame)
  })
  app.put('/api/vision/:id',guard('vision',true),async(req,res)=>{
   if(req.user.rol_id!=='administrador')throw invalid(403,'Se requiere autorización administrativa.')
   const id=key.parse(req.params.id)
   const {occupancy,reason,...settings}=config.parse(req.body)
   await transaction(db,async client=>{
    const {rows:[d]}=await client.query(`SELECT d.*,a.activo AS acceso_activo,b.activo AS edificio_activo FROM dispositivos d
     JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id WHERE d.id=$1 FOR UPDATE OF d`,[id])
    if(!d||d.origen!=='fisico')throw invalid(404,'Dispositivo físico inexistente.')
    if(settings.enabled&&!(d.activo&&d.acceso_activo&&d.edificio_activo))throw invalid(409,'El dispositivo y su acceso deben estar activos.')
    const value={...settings,generation:randomUUID()}
    await client.query(`UPDATE dispositivos SET vision=$2,vision_aforo=$3,vision_run=NULL,vision_contact=NULL,ultima_comunicacion=CASE WHEN $4 THEN NULL ELSE ultima_comunicacion END,
     monitoreo_http=CASE WHEN $4 THEN false ELSE monitoreo_http END,revision_contador=revision_contador+1 WHERE id=$1`,
     [id,JSON.stringify(value),occupancy??null,settings.enabled])
    await client.query('INSERT INTO auditoria(usuario_id,accion) VALUES ($1,$2)',[req.user.id,
     'Configuró visión en '+id+(settings.enabled?' (activa)':' (detenida)')+(reason?' con aforo '+occupancy+'. Motivo '+reason:'')])
   })
   memory.delete(id)
   signal()
   res.json({ok:true})
  })
 }
 return {internal,publicRoutes}
}
