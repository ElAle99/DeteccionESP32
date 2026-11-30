import React,{useEffect,useState} from 'react'

const defaults={enabled:false,a:[.15,.5],b:[.85,.5],reverse:false,confidence:.5,fps:8,size:320,objects:false,motion:.025,roi:[0,0,1,1]}
const states={stopped:'Detenida',connecting:'Conectando',connected:'Conectada',offline:'Sin comunicación',error:'Error de procesamiento'}
const metric=(value,unit='')=>value==null?'—':value+unit

export default function Vision({api,admin,write}){
  const [rows,setRows]=useState([])
  const [selected,setSelected]=useState('')
  const [draft,setDraft]=useState(defaults)
  const [point,setPoint]=useState('')
  const [frame,setFrame]=useState('')
  const [original,setOriginal]=useState(false)
  const [services,setServices]=useState(null)
  const [events,setEvents]=useState([])
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [occupancy,setOccupancy]=useState('')
  const [reason,setReason]=useState('')
  const [configured,setConfigured]=useState(null)
  const row=rows.find(item=>item.id===selected)??rows[0]
  const live=row?.metrics
  const editable=admin&&write
  useEffect(()=>{
    let active=true
    async function refresh(){
      try{const [data,health]=await Promise.all([api('vision'),api('vision/status')]);if(active){setRows(data);setServices(health)}}
      catch(e){if(active){setError(e.message);setServices(null)}}
    }
    refresh()
    const timer=setInterval(refresh,1250)
    return ()=>{active=false;clearInterval(timer)}
  },[api])
  useEffect(()=>{
    if(!row||configured===row.id)return
    setConfigured(row.id)
    setDraft({...defaults,ip:row.ip_contador??'172.16.1.81',...row.config})
    setOccupancy('')
    setReason('')
    setPoint('')
  },[row?.id,configured])
  useEffect(()=>{
    setEvents([])
    if(!row?.id)return
    let enabled=true
    const refresh=()=>api('vision/'+row.id+'/eventos').then(value=>{if(enabled)setEvents(value)}).catch(()=>{})
    refresh()
    const timer=setInterval(refresh,2500)
    return ()=>{enabled=false;clearInterval(timer)}
  },[api,row?.id])
  useEffect(()=>{
    setFrame('')
    if(!row?.config?.enabled)return
    const controller=new AbortController()
    let objectUrl
    let timer
    async function refresh(){
      try{
        const blob=await api('vision/'+row.id+'/frame'+(original?'?tipo=original':''),{download:true,signal:controller.signal})
        if(controller.signal.aborted)return
        const previous=objectUrl
        objectUrl=URL.createObjectURL(blob)
        setFrame(objectUrl)
        if(previous)URL.revokeObjectURL(previous)
      }catch{}
      if(!controller.signal.aborted)timer=setTimeout(refresh,350)
    }
    refresh()
    return ()=>{controller.abort();clearTimeout(timer);if(objectUrl)URL.revokeObjectURL(objectUrl)}
  },[api,row?.id,row?.config?.enabled,row?.config?.generation,original])

  async function save(enabled,calibrate=false){
    if(!row||busy)return
    setBusy(true);setError('');setNotice('')
    try{
      await api('vision/'+row.id,{method:'PUT',body:{...draft,enabled,...(calibrate&&occupancy!==''?{occupancy:Number(occupancy),reason}:{})}})
      setRows(await api('vision'))
      setNotice(enabled?'Visión activa.':'Configuración guardada.')
      setOccupancy('');setReason('')
    }catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  async function operate(restart){
    setBusy(true);setError('');setNotice('')
    try{
      const result=await api(restart?'vision/'+row.id+'/reinicio':'vision/probe',{method:'POST',body:{ip:draft.ip}})
      setNotice(restart?'Reinicio solicitado. Verifica el estado de la cámara para confirmar la reconexión.':'JPEG recibido · '+result.bytes+' bytes · '+result.latencia+' ms')
    }catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  function place(event){
    if(!point)return
    const bounds=event.currentTarget.getBoundingClientRect()
    setDraft(previous=>({...previous,[point]:[(event.clientX-bounds.left)/bounds.width,(event.clientY-bounds.top)/bounds.height]}))
    setPoint('')
  }
  const changed=(name,value)=>setDraft(previous=>({...previous,[name]:value}))
  const counters=[
    ['Personas visibles',metric(live?.visible)],['Entradas',metric(row?.entradas)],['Salidas',metric(row?.salidas)],
    ['Aforo del acceso',metric(row?.aforo)],['Captura',metric(live?.fps,' FPS')],['Procesamiento',metric(live?.processing,' FPS')],
    ['Latencia local',metric(live?.latency,' ms')],['Uso de GPU',metric(live?.gpu,' %')]
  ]
  return <div className="grid gap-4">
    {error&&<p className="error" role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    <section className="card controls"><span>Servidor · {services?.servidor?'Activo':'Sin comunicación'}</span><span>PostgreSQL · {services?.postgresql?'Disponible':'Sin confirmar'}</span><span>Procesador IA · {services?.procesador?'Disponible':'Sin comunicación'}</span></section>
    {!row?<section className="card">Registra un dispositivo físico para configurar visión.</section>:<>
      <section className="card controls">
        <label>Dispositivo<select value={row.id} onChange={event=>setSelected(event.target.value)}>
          {rows.map(item=><option key={item.id} value={item.id}>{item.nombre}</option>)}
        </select></label>
        <span className="tag">{states[live?.state]??'Sin comunicación'}</span>
        {live?.engine&&<span>{live.engine}</span>}
        {live?.state==='connected'&&<span>{live.motion?'Movimiento detectado':'Sin movimiento'}</span>}
        {editable&&<button className="secondary" disabled={busy} onClick={()=>operate(false)}>Probar conexión</button>}
        {editable&&row.config?.enabled&&<button className="secondary" disabled={busy} onClick={()=>operate(true)}>Reiniciar procesamiento</button>}
        {editable&&<button className="primary" disabled={busy} onClick={()=>save(!row.config?.enabled)}>{row.config?.enabled?'Detener IA':'Iniciar IA'}</button>}
      </section>
      <section className="card grid gap-3">
        <div className="controls justify-between"><h2>{original?'Video original':'Video procesado'}</h2><button className="secondary" onClick={()=>setOriginal(value=>!value)}>{original?'Ver procesado':'Ver original'}</button>
          {frame&&<button className="secondary" onClick={()=>document.getElementById('vision-preview')?.requestFullscreen?.().catch(()=>setError('No se pudo abrir pantalla completa.'))}>Pantalla completa</button>}
        </div>
        <div id="vision-preview" className="vision-preview">
          {frame?<div className="vision-image" onClick={place}>
            <img src={frame} alt="Fotograma procesado de la cámara autorizada"/>
            {editable&&<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <defs><marker id="vision-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#ffd166"/></marker></defs>
              <line markerEnd="url(#vision-arrow)" x1={(draft.a[0]+draft.b[0])*50} y1={(draft.a[1]+draft.b[1])*50}
                x2={(draft.a[0]+draft.b[0])*50+(draft.reverse?1:-1)*(draft.b[1]-draft.a[1])*12}
                y2={(draft.a[1]+draft.b[1])*50+(draft.reverse?-1:1)*(draft.b[0]-draft.a[0])*12}/>
              <line x1={draft.a[0]*100} y1={draft.a[1]*100} x2={draft.b[0]*100} y2={draft.b[1]*100} vectorEffect="non-scaling-stroke"/>
            </svg>}
          </div>:<p>En espera de un fotograma procesado.</p>}
        </div>
        {frame&&live?.state!=='connected'&&<p>Último fotograma recibido.</p>}
        {editable&&frame&&<div className="controls">
          {['a','b'].map(name=><button key={name} className="secondary" onClick={()=>setPoint(name)}>{point===name?'Selecciona un punto en el video':'Ubicar punto '+name.toUpperCase()}</button>)}
        </div>}
      </section>
      <section className="grid-cards">{counters.map(([label,value])=><div className="card" key={label}><p>{label}</p><strong className="metric">{value}</strong></div>)}</section>
      {editable&&<form className="card grid gap-3" onSubmit={event=>{event.preventDefault();save(Boolean(row.config?.enabled),true)}}>
        <h2>Configuración y calibración</h2>
        <div className="controls">
          <label>IPv4 autorizada<input required value={draft.ip??''} onChange={event=>changed('ip',event.target.value)}/></label>
          <label>Sensibilidad de movimiento<input type="number" min=".005" max=".20" step=".005" value={draft.motion} onChange={event=>changed('motion',Number(event.target.value))}/></label>
          <label>Confianza mínima<input type="number" min=".15" max=".95" step=".01" value={draft.confidence} onChange={event=>changed('confidence',Number(event.target.value))}/></label>
          <label>Procesamiento máximo (FPS)<input type="number" min="1" max="20" value={draft.fps} onChange={event=>changed('fps',Number(event.target.value))}/></label>
          <label>Resolución de inferencia<select value={draft.size} onChange={event=>changed('size',Number(event.target.value))}>{[320,480,640].map(size=><option key={size}>{size}</option>)}</select></label>
          <label><input type="checkbox" checked={draft.reverse} onChange={event=>changed('reverse',event.target.checked)}/>Invertir dirección</label>
          <label><input type="checkbox" checked={draft.objects} onChange={event=>changed('objects',event.target.checked)}/>Clasificar otros objetos</label>
        </div>
        <div className="controls">
          {['Izquierda','Arriba','Derecha','Abajo'].map((label,index)=><label key={label}>Zona · {label}
            <input type="number" min="0" max="1" step=".01" value={draft.roi[index]} onChange={event=>{
              const next=[...draft.roi];next[index]=Number(event.target.value);changed('roi',next)
            }}/></label>)}
          {['a','b'].flatMap(name=>['X','Y'].map((axis,index)=><label key={name+axis}>Punto {name.toUpperCase()} · {axis}
            <input type="number" min="0" max="1" step=".001" value={Number(draft[name][index].toFixed(3))} onChange={event=>{
              const next=[...draft[name]];next[index]=Number(event.target.value);changed(name,next)
            }}/></label>))}
        </div>
        <div className="controls">
          <label>Ocupación verificada<input type="number" min="0" max="1000000" value={occupancy} onChange={event=>setOccupancy(event.target.value)}/></label>
          <label>Motivo de calibración<input required={occupancy!==''} minLength="10" value={reason} onChange={event=>setReason(event.target.value)}/></label>
          <button className="primary" disabled={busy}>Guardar configuración</button>
        </div>
      </form>}
      <section className="card"><h2>Últimos cruces confirmados</h2>{events.length?<ul>{events.map(event=><li key={event.event_id}>{event.tipo==='entrada'?'Entrada':'Salida'} · {new Date(event.fecha).toLocaleString('es-MX',{timeZone:'America/Cancun'})} · {Math.round(event.vision.confianza*100)} %</li>)}</ul>:<p>Sin cruces de IA registrados.</p>}</section>
      <section className="card"><h2>Últimas detecciones visibles</h2>
        {live?.detections?.length?<ul>{live.detections.map((item,index)=><li key={index}>{item.label==='person'?'Persona':item.label} · {Math.round(item.confidence*100)} %</li>)}</ul>:<p>Sin detecciones activas.</p>}
      </section>
    </>}
  </div>
}
