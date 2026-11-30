import {z} from 'zod'
import bcrypt from 'bcryptjs'
import {transaction} from './db.ts'
import {digest} from './security.ts'
import {invalid,key} from './monitor.ts'

export const roleName=name=>name==='Administrador'?'administrador':name==='Operador'?'operador':name
const pk=z.string().regex(/^\d{1,18}$/)
const title=z.string().trim().min(1).max(100)
const desc=z.string().trim().max(1000).optional()
const schemas={
 edificios:z.object({nombre:title,descripcion:desc,capacidad:z.coerce.number().int().min(1).max(1000000),activo:z.boolean(),demostrativo:z.boolean().default(false)}),
 accesos:z.object({nombre:title,edificio_id:pk,activo:z.boolean()}),
 dispositivos:z.object({id:key.max(50),nombre:title,modelo:title,tipo:z.string().trim().min(1).max(50),acceso_id:pk,
  sensor_id:key,intervalo:z.coerce.number().int().min(500).max(60000),origen:z.enum(['fisico','simulador']),activo:z.boolean(),
  token:z.string().min(24).max(256).optional()}),
 usuarios:z.object({nombre:title,correo:z.email().max(150),rol_id:z.string().min(1).max(50),activo:z.boolean(),password:z.string().min(12).max(72).optional()})
}
const updateSet={
 edificios:`UPDATE public.ubicaciones SET nombre=$1,descripcion=$2,capacidad_maxima=$3,activa=$4,smartaccess_demo=$5 WHERE id=$6
  AND (smartaccess_demo=$5 OR NOT EXISTS(SELECT 1 FROM public.accesos a WHERE a.ubicacion_id=$6))`,
 accesos:`UPDATE public.accesos SET nombre=$1,ubicacion_id=$2,activo=$3 WHERE id=$4
  AND (ubicacion_id=$2 OR NOT EXISTS(SELECT 1 FROM public.dispositivos WHERE acceso_id=$4))`,
 dispositivos:`UPDATE public.dispositivos SET nombre=$1,modelo=$2,modelo_camera=$3,acceso_id=$4,estado=$5 WHERE codigo=$6
  AND (acceso_id=$4 OR NOT EXISTS(SELECT 1 FROM public.eventos_conteo WHERE dispositivo_id=public.dispositivos.id)) RETURNING id`,
 usuarios:`UPDATE public.usuarios SET nombre=$1,correo=$2,rol_id=$3,activo=$4,password_hash=coalesce($5,password_hash) WHERE id=$6`
}
const insertSet={
 edificios:'INSERT INTO public.ubicaciones(nombre,descripcion,capacidad_maxima,activa,smartaccess_demo) VALUES($1,$2,$3,$4,$5)',
 accesos:'INSERT INTO public.accesos(nombre,ubicacion_id,activo) VALUES($1,$2,$3)',
 dispositivos:'INSERT INTO public.dispositivos(nombre,modelo,modelo_camera,acceso_id,estado,codigo) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
 usuarios:'INSERT INTO public.usuarios(nombre,correo,rol_id,activo,password_hash) VALUES($1,$2,$3,$4,$5)'
}
export function installRockyAdmin(app,db,guard,admin,audit,signal){
 async function save(req,res){
  const module=req.params.module
  const data=schemas[module].parse(req.body)
  const id=req.params.id===undefined?null:(module==='dispositivos'?key:pk).parse(req.params.id)
  await transaction(db,async client=>{
   let args
   if(module==='edificios')args=[data.nombre,data.descripcion??'',data.capacidad,data.activo,data.demostrativo]
   if(module==='accesos')args=[data.nombre,data.edificio_id,data.activo]
   if(module==='dispositivos'){
    if(id&&id!==data.id)throw invalid(409,'El codigo del dispositivo es inmutable.')
    const {rows:[site]}=await client.query(`SELECT u.smartaccess_demo FROM public.accesos a JOIN public.ubicaciones u ON u.id=a.ubicacion_id WHERE a.id=$1`,[data.acceso_id])
    if(!site||site.smartaccess_demo!==(data.origen==='simulador'))throw invalid(409,'Usa una ubicacion del mismo origen.')
    const {rows:[old]}=await client.query(`SELECT c.smartaccess,d.estado FROM public.dispositivos d LEFT JOIN public.configuraciones_dispositivo c
     ON d.id=c.dispositivo_id WHERE d.codigo=$1 FOR UPDATE OF d`,[data.id])
    if(old&&(old.smartaccess?.origen??'fisico')!==data.origen)throw invalid(409,'El origen existente es inmutable.')
    if(data.origen==='simulador'&&!old?.smartaccess?.token_hash&&!data.token)throw invalid(400,'Se requiere un token IoT.')
    args=[data.nombre,data.modelo,data.tipo,data.acceso_id,data.activo?(old&&old.estado.toLowerCase()!=='mantenimiento'?old.estado:'offline'):'mantenimiento']
    if(!id)args.push(data.id)
    const changed=await client.query((id?updateSet:insertSet)[module],id?[...args,id]:args)
    if(!changed.rowCount)throw invalid(409,'Acceso o dispositivo incompatible con el historial.')
    const meta={...(old?.smartaccess??{}),origen:data.origen,sensor_id:data.sensor_id,intervalo:data.intervalo}
    if(data.token)meta.token_hash=digest(data.token)
    await client.query(`INSERT INTO public.configuraciones_dispositivo(dispositivo_id,algoritmo,smartaccess) VALUES($1,'SmartAccess',$2)
     ON CONFLICT(dispositivo_id) DO UPDATE SET smartaccess=excluded.smartaccess,actualizada_en=now()`,[changed.rows[0].id,JSON.stringify(meta)])
   }
   if(module==='usuarios'){
    const {rows:[role]}=await client.query("SELECT id FROM public.roles WHERE CASE nombre WHEN 'Administrador' THEN 'administrador' WHEN 'Operador' THEN 'operador' ELSE nombre END=$1",[data.rol_id])
    if(!role)throw invalid(400,'Rol inexistente.')
    if(id===String(req.user.id)&&(!data.activo||data.rol_id!=='administrador'))throw invalid(409,'Conserva tu acceso administrativo.')
    if(!id&&!data.password)throw invalid(400,'Se requiere contrasena.')
    if(data.password&&Buffer.byteLength(data.password,'utf8')>72)throw invalid(400,'La contrasena supera 72 bytes.')
    args=[data.nombre,data.correo.toLowerCase(),role.id,data.activo,data.password?await bcrypt.hash(data.password,12):null]
   }
   if(module!=='dispositivos'){
    const result=await client.query((id?updateSet:insertSet)[module],id?[...args,id]:args)
    if(!result.rowCount)throw invalid(409,'Registro inexistente o relacionado con el historial.')
   }
   if(module==='usuarios'&&id&&(data.password||!data.activo))await client.query('UPDATE public.sesiones_usuario SET revocada=true WHERE usuario_id=$1',[id])
   await audit(client,req.user.id,(id?'Actualizo ':'Registro ')+module+' '+(id??data.nombre))
  })
  signal();res.status(id?200:201).json({ok:true})
 }
 for(const name of Object.keys(schemas)){
  const set=(req,_,next)=>{req.params.module=name;next()}
  app.post('/api/'+name,guard(name,true),admin,set,save)
  app.put('/api/'+name+'/:id',guard(name,true),admin,set,save)
 }
 app.put('/api/roles/:id',guard('roles',true),admin,async(req,res)=>{
  const name=z.string().min(1).max(50).parse(req.params.id)
  if(name==='administrador')throw invalid(409,'El rol Administrador no es editable.')
  const changes=z.record(z.string().regex(/^[A-Za-z0-9_-]{1,30}$/),z.boolean()).parse(req.body)
  await transaction(db,async client=>{
   const {rows:[role]}=await client.query("SELECT id FROM public.roles WHERE CASE nombre WHEN 'Operador' THEN 'operador' ELSE nombre END=$1 AND nombre<>'Administrador' FOR UPDATE",[name])
   if(!role)throw invalid(404,'Rol inexistente.')
   const {rows:modules}=await client.query('SELECT id,clave FROM public.modulos')
   if(Object.keys(changes).some(value=>!modules.some(m=>m.clave===value)))throw invalid(400,'Modulo desconocido.')
   for(const module of modules){
    const enabled=Object.hasOwn(changes,module.clave)
    const write=changes[module.clave]===true
    await client.query(`INSERT INTO public.permisos(rol_id,modulo_id,puede_ver,puede_crear,puede_editar) VALUES($1,$2,$3,$4,$4)
     ON CONFLICT(rol_id,modulo_id) DO UPDATE SET puede_ver=excluded.puede_ver,puede_crear=excluded.puede_crear,puede_editar=excluded.puede_editar`,[role.id,module.id,enabled,write])
   }
   await audit(client,req.user.id,'Actualizo permisos de '+name)
  })
  signal();res.json({ok:true})
 })
 app.post('/api/dispositivos/:id/mantenimiento',guard('dispositivos',true),admin,async(req,res)=>{
  const id=key.parse(req.params.id)
  const {activo,motivo}=z.object({activo:z.boolean(),motivo:z.string().trim().min(10).max(400)}).parse(req.body)
  await transaction(db,async client=>{
   const result=await client.query('UPDATE public.dispositivos SET estado=$2 WHERE codigo=$1',[id,activo?'offline':'mantenimiento'])
   if(!result.rowCount)throw invalid(404,'Dispositivo inexistente.')
   await audit(client,req.user.id,'Mantenimiento '+id+': '+motivo)
  })
  signal();res.json({ok:true})
 })
 app.post('/api/dispositivos/:id/reinicio',guard('dispositivos',true),admin,(_,res)=>res.status(409).json({error:'El dispositivo no ofrece reinicio fisico verificable.'}))
}
