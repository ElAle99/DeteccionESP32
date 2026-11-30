@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node.exe >nul 2>&1 || goto no_node
where npm.cmd >nul 2>&1 || goto no_node
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" || goto no_node

if not exist ".env" (
  echo Copia .env.example a .env y configura tu PostgreSQL y credenciales locales.
  goto fail
)
if not exist "node_modules\express\package.json" (
  call npm.cmd ci
  if errorlevel 1 goto fail
)
node --env-file=.env -e "const e=process.env; process.exit(e.DATABASE_URL && e.IOT_DEMO_TOKEN?.length >= 24 ? 0 : 1)"
if errorlevel 1 (
  echo Revisa DATABASE_URL e IOT_DEMO_TOKEN en .env.
  goto fail
)

if /i "%~1"=="--lan" (
  set "BIND_HOST=0.0.0.0"
  echo Modo LAN. Elige la IPv4 del adaptador conectado al ESP32 y al celular.
  ipconfig
) else if not "%~1"=="" (
  echo Uso: iniciar-smartaccess.bat [--lan]
  goto fail
)

start "SmartAccess - Backend" cmd.exe /d /k npm.cmd start
set "ATTEMPTS=0"
:health
node --env-file=.env -e "const h=process.env.BIND_HOST; const p=process.env.PORT || 3001; const host=!h||h==='0.0.0.0'?'127.0.0.1':h; fetch('http://'+host+':'+p+'/api/salud',{signal:AbortSignal.timeout(1200)}).then(async r=>{if(!r.ok||(await r.json()).estado!=='activo')process.exitCode=1}).catch(()=>{process.exitCode=1})"
if not errorlevel 1 goto simulator
set /a ATTEMPTS+=1 >nul
if %ATTEMPTS% geq 15 (
  echo La API no responde. Revisa la ventana del backend y la configuracion de PostgreSQL.
  goto fail
)
timeout /t 1 /nobreak >nul
goto health

:simulator
start "SmartAccess - Simulador" cmd.exe /d /k npm.cmd run simulate -- --connected
echo Backend y simulador iniciados. Cierra sus ventanas o pulsa Ctrl+C para detenerlos.
popd
exit /b 0

:no_node
echo Instala Node.js 24 o posterior y asegurate de que node y npm esten en el PATH.
:fail
popd
exit /b 1
