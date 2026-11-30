import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {pool,transaction} from './db.ts'
import {hashPassword,digest} from './security.ts'

export async function initialize(db, env=process.env){
 if(!db||!env.ADMIN_EMAIL||(env.ADMIN_PASSWORD?.length??0)<12)
  throw new Error('Configura DATABASE_URL, ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 12 caracteres).')
 if(env.IOT_DEMO_TOKEN&&env.IOT_DEMO_TOKEN.length<24)throw new Error('IOT_DEMO_TOKEN requiere al menos 24 caracteres.')
 const {rows:[target]}=await db.query("SELECT current_database() AS name, to_regclass('public.eventos_conteo') IS NOT NULL AS original")
 if(target.name==='smartaccess_pablo'||target.original)throw new Error('Este inicializador local no es compatible con el esquema original de Rocky.')
 await transaction(db,async client=>{
  for(const file of ['estructura/001_base.sql','migraciones/002_lecturas_sesiones.sql','migraciones/003_administracion.sql','migraciones/004_identidad_lectura.sql','migraciones/005_monitoreo_web.sql','migraciones/006_contador_http.sql','migraciones/007_vision.sql','registros/001_roles.sql','registros/002_demo.sql']){
   await client.query(await readFile(new URL('../../database/'+file,import.meta.url),'utf8'))
  }
  await client.query("INSERT INTO usuarios(nombre,correo,password_hash,rol_id) VALUES ('Administrador',$1,$2,'administrador') ON CONFLICT DO NOTHING",[env.ADMIN_EMAIL.toLowerCase(),await hashPassword(env.ADMIN_PASSWORD)])
  if(env.IOT_DEMO_TOKEN)for(const [suffix,model,type,interval] of [['001','ESP32-S3 + OV3660','Cámara',500],['002','ESP32-S3 + OV3660','Cámara',1000],['003','Doble barrera IR','Infrarrojo',2000]]){
   await client.query("INSERT INTO dispositivos(id,acceso_id,sensor_id,nombre,modelo,tipo,intervalo,origen,token_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,'simulador',$8) ON CONFLICT DO NOTHING",
    ['ESP32-'+suffix,'PUERTA-'+suffix,'CAM-'+suffix,'Sensor '+suffix,model,type,interval,digest(env.IOT_DEMO_TOKEN+':'+suffix)])
  }
 })
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{await initialize(pool);console.log('Inicialización completada.')}
 finally{await pool?.end()}
}

