import React,{useEffect,useState} from 'react'
const clock = new Intl.DateTimeFormat('es-MX',{timeZone:'America/Cancun',dateStyle:'short',timeStyle:'medium'})
const date = value => value?clock.format(new Date(value)):'—'
const origin = value => value==='simulador'?'Simulado':'Físico'
const search = fields => new URLSearchParams(Object.entries(fields).filter(([,value])=>value!==''&&value!=null)).toString()
const endpoint = (path,fields) => path+'?'+search(fields)
const counterStates={conectado:'Conectado',desconectado:'Desconectado',sin_comunicacion:'Sin comunicación',pausado:'Monitoreo pausado'}
const countOf=row=>row?.contador_entradas==null?'—':row.contador_entradas+row.contador_salidas
const modes=[{id:'simulador',nombre:'Simulador'},{id:'fisico',nombre:'Sensores físicos'}]
const channels={fps:'FPS',wifi_rssi:'Wi-Fi',temperatura:'Temperatura del chip',psram_libre:'PSRAM libre'}
const scalar = value => value==null?'—':typeof value==='boolean'?value?'Sí':'No':String(value)
function useData(api,path,revision){
  const [state,setState]=useState({path:null,value:null,error:''})
  useEffect(()=>{
    if(!path)return
    const controller=new AbortController()
    api(path,{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted)setState({path,value,error:''})
    }).catch(error=>{
      if(!controller.signal.aborted)setState(previous=>({path,value:previous.path===path?previous.value:null,error:error.message}))
    })
    return ()=>controller.abort()
  },[api,path,revision])
  return state.path===path?state:{value:null,error:''}
}
function Notice({error}){return error?<p role="alert" className="error">{error}</p>:null}
function Select({label,value,onChange,options,empty}){
  return <label>{label}<select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}>
    {empty&&<option value="">{empty}</option>}
    {options.map(({id,nombre})=><option key={id} value={id}>{nombre}</option>)}
  </select></label>
}
function Table({rows,columns,action,empty='Sin registros para esta consulta.'}){
  if(!rows?.length)return <p className="py-4">{empty}</p>
  return <div className="table-wrap"><table><thead><tr>{columns.map(([label])=><th key={label} scope="col">{label}</th>)}{action&&<th scope="col">Acciones</th>}</tr></thead>
    <tbody>{rows.map((row,index)=><tr key={row.event_id??row.id??index}>{columns.map(([label,field])=><td key={label}>{typeof field==='function'?field(row):scalar(row[field])}</td>)}{action&&<td>{action(row)}</td>}</tr>)}</tbody>
  </table></div>
}
const movements=[['Fecha (Bacalar)',x=>date(x.fecha)],['Edificio','edificio'],['Acceso','acceso'],['Dispositivo','dispositivo_id'],['Dirección','tipo'],['Detectadas','cantidad'],['Confirmadas','confirmado'],['Aforo','aforo'],['Origen',x=>x.vision?'Visión artificial':origin(x.origen)]]
const telemetry=[['Fecha (Bacalar)',x=>date(x.fecha)],['Acceso','acceso'],['Dispositivo','dispositivo_id'],['Sensor','sensor_id'],['Canal',x=>channels[x.variable]??x.variable],['Valor',x=>x.valor+' '+x.unidad],['Origen',x=>origin(x.origen)]]
export function Dashboard({api,revision,historyAllowed}){
  const [mode,setMode]=useState('')
  const [building,setBuilding]=useState('')
  const [device,setDevice]=useState('')
  const {value:data,error}=useData(api,endpoint('dashboard',{origen:mode,edificio:building}),revision)
  const selected=data?.dispositivos.find(x=>x.id===device)??data?.dispositivos[0]
  const readings=useData(api,selected?endpoint('sensores/ultimo',{origen:data.origen,dispositivo:selected.id,edificio:data.edificio}):null,revision)
  const buildingRow=data?.edificios.find(x=>x.id===data.edificio)
  const hours=data?.stats.hours??[]
  const max=Math.max(1,...hours.flatMap(x=>[x.entradas,x.salidas]))
  return <div className="grid gap-4">
    <section className="card controls">
      <Select label="Origen" value={mode||data?.origen||'simulador'} options={modes} onChange={value=>{setMode(value);setBuilding('');setDevice('')}}/>
      <Select label="Edificio" value={building||data?.edificio||''} options={data?.edificios??[]} empty={data?.edificios.length?'Selección automática':'Sin edificios disponibles'} onChange={value=>{setBuilding(value);setDevice('')}}/>
      <span className="tag">{origin(data?.origen??(mode||'simulador'))} · Hora de Bacalar</span>
    </section>
    <Notice error={error||readings.error}/>
    {buildingRow&&<>
      <section className="grid-cards" aria-label="Indicadores del edificio">
        {[
          ['Aforo actual',buildingRow.aforo_disponible===false?'No disponible':buildingRow.aforo+' / '+buildingRow.capacidad],
          ['Entradas de hoy',data.stats.summary.entradas],['Salidas de hoy',data.stats.summary.salidas],
          ['Dispositivos en línea',data.dispositivos.filter(x=>x.conectado).length+' / '+data.dispositivos.length]
        ].map(([label,value])=><div className="card" key={label}><p>{label}</p><div className="metric">{value}</div></div>)}
      </section>
      <section className="card"><h2>Flujo por hora</h2><p>Entradas en verde · Salidas en azul</p>
        <div className="table-wrap"><div className="chart">{hours.map(hour=><div className="hour" key={hour.etiqueta}>
          <div className="bars"><meter className="entry" min="0" max={max} value={hour.entradas} aria-label={hour.etiqueta+' entradas '+hour.entradas}/><meter className="exit" min="0" max={max} value={hour.salidas} aria-label={hour.etiqueta+' salidas '+hour.salidas}/></div>{hour.etiqueta.slice(0,2)}
        </div>)}</div></div>
      </section>
      {selected?.vision_activa&&<section className="card"><h2>Visión artificial del acceso</h2><p>Aforo estimado · {selected.vision_aforo??'No disponible'}</p></section>}
      {selected?.ip_contador&&!selected.vision_activa&&<section className="card"><h2>Contadores acumulados del dispositivo</h2><p>{counterStates[selected.estado_contador]} · {date(selected.ultima_comunicacion)}</p><div className="grid-cards mt-3"><div>Entradas <strong>{scalar(selected.contador_entradas)}</strong></div><div>Salidas <strong>{scalar(selected.contador_salidas)}</strong></div><div>Total de pasos <strong>{countOf(selected)}</strong></div></div></section>}
      <section className="card grid gap-3"><div className="controls justify-between"><h2>Telemetría del dispositivo</h2>
        <Select label="Dispositivo" value={selected?.id??''} options={data.dispositivos} empty={selected?undefined:'Sin dispositivos'} onChange={setDevice}/>
      </div><div className="grid-cards">{Object.entries(channels).map(([key,label])=>{
        const row=readings.value?.rows.find(item=>item.variable===key)
        return <div key={key}><p>{label}</p><strong>{row?row.valor+' '+row.unidad:'Sin lectura'}</strong>{row&&<small>{date(row.fecha)}{!selected?.conectado?' · Última conocida':''}</small>}</div>
      })}</div>
      {selected&&historyAllowed&&<TelemetryTrend api={api} selected={selected} mode={data.origen} building={data.edificio} revision={revision}/>}
      </section>
      <section className="card"><h2>Movimientos recientes</h2><Table rows={data.eventos} columns={movements}/></section>
    </>}
  </div>
}
function TelemetryTrend({api,selected,mode,building,revision}){
  const [channel,setChannel]=useState('wifi_rssi')
  const trend=useData(api,selected&&channel?endpoint('sensores/historial',{origen:mode,dispositivo:selected.id,edificio:building,canal:channel}):null,revision)
  const series=[...(trend.value?.rows??[])].reverse()
  const baseline=Math.min(0,...series.map(row=>row.valor))
  const ceiling=Math.max(1,...series.map(row=>row.valor))
  if(trend.error?.includes('Permiso insuficiente'))return null
  return <div className="grid gap-3">
    <Select label="Canal para la tendencia" value={channel} options={Object.entries(channels).map(([id,nombre])=>({id,nombre}))} onChange={setChannel}/>
    <Notice error={trend.error}/>
    {series.length?<div className="table-wrap">
      <p>?ltimas {series.length} muestras ? Escala {baseline} a {ceiling} {series.at(-1).unidad}</p>
      <div className="trend" aria-label="Tendencia de telemetr?a">{series.map(row=><div className="bars" key={row.event_id}>
        <meter className="entry" min={baseline} max={ceiling} value={row.valor} aria-label={date(row.fecha)+' ? '+row.valor+' '+row.unidad}/>
      </div>)}</div>
    </div>:<p>Sin muestras para este canal.</p>}
  </div>
}
export function History({api,revision,name}){
  const [draft,setDraft]=useState({})
  const [filters,setFilters]=useState({})
  const [page,setPage]=useState(1)
  const [metrics,setMetrics]=useState(false)
  const [message,setMessage]=useState('')
  const catalog=useData(api,'filtros',0)
  const data=useData(api,name==='historial'?endpoint(metrics?'sensores/historial':'historial',{...filters,pagina:page}):null,revision)
  const set=(key,value)=>setDraft(state=>({...state,[key]:value}))
  const doors=catalog.value?.accesos.filter(row=>!draft.edificio||row.edificio_id===draft.edificio)??[]
  const devices=catalog.value?.dispositivos.filter(row=>(!draft.acceso||draft.acceso===row.acceso_id)&&(!draft.edificio||doors.some(door=>door.id===row.acceso_id)))??[]
  async function download(format){
    setMessage('')
    try{
      const blob=await api(endpoint('reportes',{...filters,formato:format}),{download:true})
      const url=URL.createObjectURL(blob)
      const link=document.createElement('a')
      link.href=url
      link.download='SmartAccess-reporte.'+format
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),1000)
    }catch(error){setMessage(error.message)}
  }
  return <div className="grid gap-4">
    <form className="card controls" onSubmit={event=>{event.preventDefault();setPage(1);setFilters(draft)}}>
      {[
        ['edificio','Edificio',catalog.value?.edificios??[]],['acceso','Acceso',doors],['dispositivo','Dispositivo',devices],
        ['sensor','Sensor',devices.map(x=>({id:x.sensor_id,nombre:x.sensor_id}))],['origen','Origen',modes],
        ['tipo','Dirección',[{id:'entrada',nombre:'Entrada'},{id:'salida',nombre:'Salida'}]]
      ].map(([key,label,options])=><Select key={key} label={label} value={draft[key]??''} empty="Todos" options={options} onChange={value=>setDraft(state=>{
        const cleared={edificio:['acceso','dispositivo','sensor'],acceso:['dispositivo','sensor'],dispositivo:['sensor']}
        return {...state,...Object.fromEntries((cleared[key]??[]).map(field=>[field,''])),[key]:value}
      })}/>)}
      {[['desde','Desde','date'],['hasta','Hasta','date'],['ubicacion','Ubicación','search'],['buscar','Buscar','search']].map(([key,label,type])=><label key={key}>{label}<input type={type} maxLength={100} value={draft[key]??''} onChange={event=>set(key,event.target.value)}/></label>)}
      <button className="primary">Aplicar filtros</button>
      <button type="button" className="secondary" onClick={()=>{setDraft({});setFilters({});setPage(1)}}>Limpiar</button>
    </form>
    <Notice error={catalog.error||data.error||message}/>
    {name==='reportes'?<section className="card"><h2>Exportar con los filtros aplicados</h2><div className="controls mt-3">{['pdf','csv','json'].map(format=><button className="secondary" key={format} onClick={()=>download(format)}>{format.toUpperCase()}</button>)}</div></section>:
      <section className="card">
        <div className="controls mb-3">{['Movimientos','Telemetría'].map((label,index)=><button key={label} className={Number(metrics)===index?'primary':'secondary'} onClick={()=>{setPage(1);setMetrics(Boolean(index))}}>{label}</button>)}</div>
        <Table rows={data.value?.rows} columns={metrics?telemetry:movements} empty={data.value?'Sin registros para esta consulta.':'Consultando…'}/>
        <div className="controls mt-3"><button className="secondary" disabled={page===1} onClick={()=>setPage(page-1)}>Anterior</button><span>Página {page} · {data.value?.total??'—'} registros</span><button className="secondary" disabled={!data.value||data.value.total<=page*20} onClick={()=>setPage(page+1)}>Siguiente</button></div>
      </section>}
  </div>
}
export function Records({api,revision,name,write}){
  const [update,setUpdate]=useState(0)
  const [error,setError]=useState('')
  const data=useData(api,name,revision+update)
  const alerts=name==='alertas'
  const columns=alerts?[['Fecha (Bacalar)',x=>date(x.fecha)],['Prioridad','importancia'],['Mensaje','mensaje'],['Estado',x=>x.resuelta?'Resuelta':x.atendida?'Atendida':'Pendiente']]:[['Fecha (Bacalar)',x=>date(x.fecha)],['Usuario','nombre'],['Acción','accion']]
  async function attend(row){
    try{await api('alertas/'+row.id,{method:'PATCH'});setUpdate(x=>x+1);setError('')}
    catch(error){setError(error.message)}
  }
  return <section className="card"><Notice error={data.error||error}/><Table rows={data.value} columns={columns} action={alerts&&write?row=>!row.atendida&&<button className="secondary" onClick={()=>attend(row)}>Marcar atendida</button>:null}/></section>
}
const definitions={
  edificios:[['nombre','Nombre'],['descripcion','Descripción'],['capacidad','Capacidad máxima','number'],['demostrativo','Demo','checkbox']],
  accesos:[['nombre','Nombre'],['edificio_id','Edificio','edificio'],['ubicacion','Ubicación']],
  dispositivos:[['nombre','Nombre'],['acceso_id','Acceso','acceso'],['sensor_id','ID del sensor'],['modelo','Modelo'],['tipo','Tipo'],['intervalo','Intervalo en ms','number'],['origen','Origen','origen'],['token','Token IoT','password']],
  usuarios:[['nombre','Nombre'],['correo','Correo','email'],['rol_id','Rol','rol'],['password','Contraseña','password']]
}
const catalogColumns={
  edificios:[['ID','id'],['Nombre','nombre'],['Capacidad','capacidad'],['Aforo',x=>x.aforo_disponible===false?'No disponible':x.aforo],['Origen',x=>origin(x.demostrativo?'simulador':'fisico')]],
  accesos:[['ID','id'],['Nombre','nombre'],['Edificio','edificio'],['Ubicación','ubicacion']],
  dispositivos:[['ID','id'],['Nombre','nombre'],['Sensor','sensor_id'],['Origen',x=>origin(x.origen)],['IP','ip_contador'],['Conexión',x=>counterStates[x.estado_contador]??(x.conectado?'En línea':'Sin comunicación')],['Total de pasos',countOf],['Último contacto',x=>date(x.ultima_comunicacion)]],
  usuarios:[['Nombre','nombre'],['Correo','correo'],['Rol','rol_id']]
}
const roleOptions=['administrador','operador','consultor'].map(id=>({id,nombre:id}))
export function Catalog({api,name,revision,write,admin,rocky}){
  const [edit,setEdit]=useState(null)
  const [calibrate,setCalibrate]=useState(null)
  const [maintenance,setMaintenance]=useState(null)
  const [counter,setCounter]=useState(null)
  const [update,setUpdate]=useState(0)
  const [notice,setNotice]=useState({error:'',status:''})
  const data=useData(api,name,revision+update)
  const buildings=useData(api,edit&&name==='accesos'?'edificios':null,update)
  const doors=useData(api,edit&&name==='dispositivos'?'accesos':null,update)
  const roles=useData(api,rocky&&admin&&name==='usuarios'?'roles':null,update)
  const options={edificio:buildings.value??[],acceso:doors.value??[],origen:modes,rol:roles.value?.roles??roleOptions}
  const fields=[...(name==='usuarios'||(rocky&&name!=='dispositivos')?[]:[['id','Identificador']]),...definitions[name],['activo','Activo','checkbox']]
  async function mutate(path,method,body,status){
    setNotice({error:'',status:''})
    try{await api(path,{method,body});setNotice({status});setUpdate(x=>x+1);return true}
    catch(error){setNotice({error:error.message});return false}
  }
  async function save(event){
    event.preventDefault()
    const values=new FormData(event.currentTarget)
    const body=Object.fromEntries(fields.map(([key,,type])=>[
      key,type==='checkbox'?values.has(key):type==='number'?Number(values.get(key)):values.get(key)
    ]).filter(([key,value])=>!['password','token'].includes(key)||value))
    if(await mutate(name+(edit.id?'/'+edit.id:''),edit.id?'PUT':'POST',body,'Registro guardado.'))setEdit(null)
  }
  async function adjust(event){
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    if(await mutate('edificios/'+calibrate.id+'/calibracion','POST',{aforo:Number(fields.get('aforo')),motivo:fields.get('motivo')},'Aforo calibrado.'))setCalibrate(null)
  }
  async function maintain(event){
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    if(await mutate('dispositivos/'+maintenance.id+'/mantenimiento','POST',{activo:!maintenance.activo,motivo:fields.get('motivo')},'Estado de mantenimiento actualizado.'))setMaintenance(null)
  }
  const editable=write&&(name!=='usuarios'||admin)
  const actions=editable?row=><div className="controls">
    <button className="secondary" onClick={()=>{setMaintenance(null);setCalibrate(null);setEdit(row)}}>Editar</button>
    {admin&&name==='edificios'&&row.activo&&row.aforo_disponible!==false&&<button className="secondary" onClick={()=>{setEdit(null);setCalibrate(row)}}>Calibrar</button>}
    {admin&&name==='dispositivos'&&<button className="secondary" onClick={()=>{setEdit(null);setMaintenance(row)}}>{row.activo?'Pausar por mantenimiento':'Reactivar'}</button>}
    {admin&&name==='dispositivos'&&row.origen==='fisico'&&<button className="secondary" onClick={()=>{setEdit(null);setMaintenance(null);setCounter(row)}}>Contador HTTP</button>}
    {admin&&name==='dispositivos'&&row.origen==='fisico'&&<button className="secondary" onClick={()=>{
      if(window.confirm('¿Confirmas la solicitud de reinicio de '+row.nombre+'?'))
        mutate('dispositivos/'+row.id+'/reinicio','POST',{confirmado:true},'Resultado recibido.')
    }}>Solicitar reinicio</button>}
  </div>:null
  return <div className="grid gap-4">
    <Notice error={notice.error||data.error||buildings.error||doors.error}/>
    {notice.status&&<p role="status">{notice.status}</p>}
    {editable&&<div><button className="primary" onClick={()=>{setEdit({activo:true});setCalibrate(null);setMaintenance(null)}}>Agregar registro</button></div>}
    {edit&&(name!=='accesos'||buildings.value)&&(name!=='dispositivos'||doors.value)&&<form className="card" onSubmit={save} key={edit.id??'nuevo'}>
      <h2>{edit.id?'Editar registro':'Nuevo registro'}</h2>
      <div className="controls my-3">
        {fields.map(([key,label,type])=>{
          const fallback=key==='intervalo'?1000:''
          if(options[type])return <label key={key}>{label}<select name={key} defaultValue={edit[key]??''} required><option value="">Seleccionar</option>{options[type].map(x=><option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label>
          if(type==='checkbox')return <label key={key}>{label}<input name={key} type="checkbox" defaultChecked={Boolean(edit[key])}/></label>
          return <label key={key}>{label}<input name={key} type={type??'text'} readOnly={key==='id'&&Boolean(edit.id)} defaultValue={edit[key]??fallback}
            autoComplete={type==='password'?'new-password':undefined} minLength={type==='password'?(key==='token'?24:12):undefined}
            min={type==='number'?(key==='intervalo'?500:1):undefined} required={key!=='descripcion'&&key!=='ubicacion'&&(type!=='password'||!edit.id)}/></label>
        })}
      </div><div className="controls"><button className="primary">Guardar</button><button className="secondary" type="button" onClick={()=>setEdit(null)}>Cancelar</button></div>
    </form>}
    {counter&&<CounterConfig key={counter.id} row={data.value?.find(row=>row.id===counter.id)??counter} api={api} close={()=>setCounter(null)} updated={()=>setUpdate(x=>x+1)}/>}
    {maintenance&&<form className="card grid gap-3" onSubmit={maintain} key={maintenance.id}>
      <h2>{maintenance.activo?'Pausar ':'Reactivar '}{maintenance.nombre}</h2>
      <label>Motivo<textarea name="motivo" minLength="10" maxLength="400" required/></label>
      <div className="controls"><button className="primary">Confirmar</button><button className="secondary" type="button" onClick={()=>setMaintenance(null)}>Cancelar</button></div>
    </form>}
    {calibrate&&<form className="card grid gap-3" onSubmit={adjust} key={calibrate.id}><h2>Calibrar aforo de {calibrate.nombre}</h2>
      <div className="controls"><label>Aforo verificado<input type="number" name="aforo" min="0" max="1000000" defaultValue={calibrate.aforo} required/></label>
      <label>Motivo de la calibración<textarea name="motivo" minLength="10" maxLength="400" required/></label></div>
      <div className="controls"><button className="primary">Confirmar calibración</button><button className="secondary" type="button" onClick={()=>setCalibrate(null)}>Cancelar</button></div>
    </form>}
    <section className="card"><Table rows={data.value} columns={[...catalogColumns[name],['Activo','activo']]} action={actions}/></section>
  </div>
}

function CounterConfig({row,api,close,updated}){
  const [ip,setIp]=useState(row.ip_contador??'172.16.1.81')
  const [error,setError]=useState('')
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  async function action(test,enabled=row.monitoreo_http){
    setBusy(true);setError('');setStatus('')
    const route='dispositivos/'+row.id+'/contador-http'
    try{
      const result=await api(route+(test?'/prueba':''),{method:test?'POST':'PUT',body:{ip,habilitado:enabled}})
      setStatus(test?'Conexión correcta. Entradas '+result.entradas+' · Salidas '+result.salidas:'Configuración guardada.')
      if(!test)updated()
    }catch(error){setError(error.message)}
    finally{setBusy(false)}
  }
  async function reconnect(){
    setBusy(true);setError('');setStatus('')
    try{
      await api('dispositivos/'+row.id+'/contador-http/reconexion',{method:'POST',body:{}})
      setStatus('Reconexión solicitada. El estado cambiará cuando se reciba una lectura válida.')
      updated()
    }catch(error){setError(error.message)}
    finally{setBusy(false)}
  }
  return <section className="card grid gap-3">
    <h2>Contador HTTP · {row.nombre}</h2>
    <p>{counterStates[row.estado_contador]??'Sin configurar'} · Última lectura {date(row.ultima_comunicacion)}</p>
    <form className="controls" onSubmit={event=>{event.preventDefault();action(false)}}>
      <label>Dirección IPv4<input value={ip} onChange={event=>setIp(event.target.value)} required/></label>
      <button className="primary" disabled={busy}>Guardar dirección</button>
      <button type="button" className="secondary" disabled={busy} onClick={()=>action(true)}>Probar conexión</button>
      {row.monitoreo_http&&<button type="button" className="secondary" disabled={busy} onClick={reconnect}>Reconectar HTTP</button>}
      <button type="button" className="secondary" disabled={busy} onClick={()=>action(false,!row.monitoreo_http)}>{row.monitoreo_http?'Desconectar monitoreo':'Conectar monitoreo'}</button>
      <button type="button" className="secondary" onClick={close}>Cerrar</button>
    </form>
    <Notice error={error}/>{status&&<p role="status">{status}</p>}
  </section>
}
export function Roles({api,admin,write}){
  const [role,setRole]=useState('operador')
  const [update,setUpdate]=useState(0)
  const [notice,setNotice]=useState({error:'',status:''})
  const data=useData(api,'roles',update)
  const editable=admin&&write&&role!=='administrador'
  async function save(event){
    event.preventDefault()
    const values=Object.fromEntries([...new FormData(event.currentTarget)].filter(([,value])=>value!=='none').map(([key,value])=>[key,value==='write']))
    try{await api('roles/'+role,{method:'PUT',body:values});setNotice({status:'Permisos guardados.'});setUpdate(x=>x+1)}
    catch(error){setNotice({error:error.message})}
  }
  return <section className="card grid gap-3">
    <div className="controls"><Select label="Rol" value={role} onChange={value=>{setRole(value);setNotice({})}} options={data.value?.roles??roleOptions}/></div>
    <Notice error={data.error||notice.error}/>{notice.status&&<p role="status">{notice.status}</p>}
    {data.value&&<form key={role+update} className="grid gap-3" onSubmit={save}>
      <div className="grid-cards">{data.value.modulos.map(({id})=>{
        const granted=data.value.permisos.find(x=>x.modulo_id===id&&x.rol_id===role)
        return <label key={id}>{id}<select name={id} disabled={!editable} defaultValue={role==='administrador'||granted?.escritura?'write':granted?'read':'none'}>
          <option value="none">Sin acceso</option><option value="read">Consulta</option>
          <option value="write" disabled={role!=='administrador'&&['roles','usuarios'].includes(id)}>Consulta y edición</option>
        </select></label>
      })}</div>{editable&&<div><button className="primary">Guardar permisos</button></div>}
    </form>}
  </section>
}
