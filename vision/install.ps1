param([switch]$Cpu)
$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    if (!(Test-Path 'vision/.venv/Scripts/python.exe')) {
        python -m venv vision/.venv
        if ($LASTEXITCODE) { throw 'No se pudo crear el entorno Python.' }
    }
    $python='vision/.venv/Scripts/python.exe'
    $index=if ($Cpu) {'cpu'} else {'cu124'}
    & $python -m pip install torch==2.6.0 torchvision==0.21.0 --index-url "https://download.pytorch.org/whl/$index"
    if ($LASTEXITCODE) { throw 'No se pudo instalar PyTorch.' }
    & $python -m pip install -r vision/requirements.txt -c vision/constraints-win.txt
    if ($LASTEXITCODE) { throw 'No se pudieron instalar las dependencias de vision.' }
    if (!(Test-Path 'vision/yolo11n.pt')) {
        curl.exe -fL --retry 2 https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt -o vision/yolo11n.pt
        if ($LASTEXITCODE) { throw 'No se pudieron descargar los pesos YOLO11n.' }
    }
    if ((Get-FileHash 'vision/yolo11n.pt' -Algorithm SHA256).Hash -ne '0EBBC80D4A7680D14987A577CD21342B65ECFD94632BD9A8DA63AE6417644EE1') { throw 'La huella del modelo no coincide.' }
    & $python -m pip check
    if ($LASTEXITCODE) { throw 'Las dependencias instaladas no son compatibles.' }
} finally { Pop-Location }
