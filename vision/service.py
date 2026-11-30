import base64
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import os
from pathlib import Path
from threading import Event, Lock, Thread
from time import monotonic
from uuid import uuid4

import cv2
from fastapi import FastAPI
import httpx
import numpy as np
import torch
ROOT = Path(__file__).resolve().parent
os.environ.setdefault('YOLO_CONFIG_DIR', str(ROOT / '.runtime' / 'ultralytics'))
from ultralytics import YOLO

from crossing import Crossings
from outbox import Outbox

MODEL = ROOT / 'yolo11n.pt'
BACKEND = os.getenv('SMARTACCESS_VISION_BACKEND', 'http://127.0.0.1:3001')
TOKEN = os.environ.get('SMARTACCESS_VISION_TOKEN', '')
ALLOWED = set(os.getenv('SMARTACCESS_COUNTER_IPS', '172.16.1.81').replace(' ', '').split(','))
STOP = Event()
HEALTH = {}
HEALTH_LOCK = Lock()


class Camera:
    def __init__(self, ip, fps):
        self.url = f'http://{ip}/frame'
        self.interval = 1/fps
        self.stop = Event()
        self.lock = Lock()
        self.frame = None
        self.status = 'connecting'
        self.epoch = 0
        self.samples = deque(maxlen=90)
        self.last_frame = None
        self.capture_error = None
        self.thread = Thread(target=self.run, daemon=True)
        self.thread.start()

    def run(self):
        with httpx.Client(timeout=httpx.Timeout(4, connect=2), trust_env=False) as client:
            while not self.stop.is_set():
                started = monotonic()
                try:
                    with client.stream('GET', self.url, params={'t': int(started*1000)}) as response:
                        response.raise_for_status()
                        if response.headers.get('content-type', '').split(';')[0].lower() != 'image/jpeg':
                            raise ValueError('Se esperaba JPEG')
                        data = bytearray()
                        for chunk in response.iter_bytes(8192):
                            data.extend(chunk)
                            if len(data) > 2_000_000:
                                raise ValueError('Fotograma demasiado grande')
                    if not (data.startswith(b'\xff\xd8') and data.endswith(b'\xff\xd9')):
                        raise ValueError('JPEG incompleto')
                    with self.lock:
                        if self.status not in ('connected', 'retrying'):
                            self.epoch += 1
                        self.last_frame = monotonic()
                        self.capture_error = None
                        self.samples.append(self.last_frame)
                        self.frame = (self.epoch, started, bytes(data))
                        self.status = 'connected'
                    self.stop.wait(max(0, self.interval-monotonic()+started))
                except (httpx.HTTPError, ValueError) as error:
                    with self.lock:
                        self.frame = None
                        self.capture_error = type(error).__name__
                        recent = self.last_frame is not None and monotonic() - self.last_frame < 4.5
                        self.status = 'retrying' if recent else 'offline'
                        if not recent:
                            self.samples.clear()
                    self.stop.wait(.35 if recent else 1)

    def take(self):
        with self.lock:
            frame, self.frame = self.frame, None
            if frame is None and self.last_frame is not None and monotonic() - self.last_frame >= 4.5:
                self.status = 'offline'
                self.samples.clear()
            return frame, self.status, rate(self.samples)


def utilization(device):
    if device != 0:
        return None
    try:
        import pynvml
        pynvml.nvmlInit()
        try:
            return pynvml.nvmlDeviceGetUtilizationRates(pynvml.nvmlDeviceGetHandleByIndex(0)).gpu
        finally:
            pynvml.nvmlShutdown()
    except Exception:
        return None


def rate(samples):
    if len(samples) < 2:
        return 0
    return min(240, round((len(samples)-1)/max(.001, samples[-1]-samples[0]), 1))


class Worker(Thread):
    def __init__(self, camera_id, cfg, outbox):
        super().__init__(daemon=True)
        self.camera_id, self.cfg, self.outbox = camera_id, cfg, outbox
        self.stop = Event()
        self.start()

    def run(self):
        cfg = self.cfg
        if cfg['ip'] not in ALLOWED:
            return
        device = 0 if torch.cuda.is_available() and os.getenv('SMARTACCESS_VISION_DEVICE') != 'cpu' else 'cpu'
        engine = f'YOLO11n / ByteTrack / {"CUDA" if device == 0 else "CPU"}'
        queue_full = False
        confirmed = {'entrada': 0, 'salida': 0}
        observed_positions = deque(maxlen=120)
        camera = Camera(cfg['ip'], cfg['fps'])
        generation = cfg['generation']
        path = f'/api/vision-worker/{self.camera_id}/state'
        tracker = Crossings(cfg['a'], cfg['b'], cfg['reverse'], band=.035, confirmations=2, far_crossing=.075)
        identities = {}
        epoch = 0
        processed = deque(maxlen=40)
        last_send = last_process = 0
        latency = visible = 0
        inference_ms = 0.0
        last_crossing = None
        latest = []
        encoded = None
        raw = None
        previous = None
        motion = False
        model = None
        runner = str(uuid4())
        config = dict(base_url=BACKEND, headers={'Authorization': 'Bearer '+TOKEN}, timeout=2, trust_env=False)
        try:
            try:
                if not MODEL.is_file():
                    raise FileNotFoundError(MODEL.name)
                model = YOLO(str(MODEL))
            except Exception:
                print('No se pudo cargar YOLO11n. Revisa la instalacion y los pesos.', flush=True)
            with httpx.Client(**config) as client:
                while not self.stop.wait(.02):
                    item, status, capture_fps = camera.take()
                    now = monotonic()
                    if model is None:
                        status = 'error'
                    if status != 'connected':
                        processed.clear()
                        latest, visible = [], 0
                    if item and model is not None:
                        new_epoch, frame_time, jpeg = item
                        if now-last_process >= 1/cfg['fps']:
                            if new_epoch != epoch:
                                tracker = Crossings(cfg['a'], cfg['b'], cfg['reverse'], band=.035, confirmations=2, far_crossing=.075)
                                identities.clear()
                                previous = None
                                for detector in getattr(getattr(model, 'predictor', None), 'trackers', []):
                                    detector.reset()
                                epoch = new_epoch
                            frame = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
                            if frame is None:
                                continue
                            scale = min(1, cfg['size']/max(frame.shape[:2]))
                            if scale < 1:
                                frame = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                            gray = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (96, 72))
                            motion = previous is not None and float(np.mean(cv2.absdiff(gray, previous) > 25)) > cfg.get('motion', .025)
                            previous = gray
                            try:
                                inference_started = monotonic()
                                result = model.track(frame, persist=True, tracker='bytetrack.yaml', imgsz=cfg['size'],
                                                     conf=min(.15, cfg['confidence']), device=device, classes=None if cfg['objects'] else [0],
                                                     verbose=False, max_det=100)[0]
                                inference_ms = round((monotonic() - inference_started) * 1000, 1)
                            except Exception:
                                if device == 0:
                                    device = 'cpu'
                                    engine = 'YOLO11n / ByteTrack / CPU'
                                    model = YOLO(str(MODEL))
                                    epoch = 0
                                    continue
                                model = None
                                continue
                            # At 0.5 FPS, two useful frames may be more than two seconds apart.
                            # Never carry tracks beyond the camera's offline cutoff.
                            track_gap = min(4.4, max(2.0, 1.8/max(capture_fps, .4)))
                            tracker.expire(now, max_gap=track_gap)
                            for key in list(identities):
                                if key not in tracker.tracks:
                                    del identities[key]
                            h, w = frame.shape[:2]
                            def pixel(point):
                                return round(point[0]*(w-1)), round(point[1]*(h-1))
                            cv2.line(frame, pixel(cfg['a']), pixel(cfg['b']), (255, 190, 40), 2)
                            latest, visible = [], 0
                            for box in result.boxes:
                                label = result.names[int(box.cls.item())]
                                confidence = float(box.conf.item())
                                x1, y1, x2, y2 = map(int, box.xyxy[0].tolist())
                                center = ((x1+x2)/2/w, y2/h)
                                if confidence < cfg['confidence']:
                                    if label == 'person' and box.id is not None:
                                        tracker.keep(int(box.id.item()), center, now)
                                    continue
                                latest.append({'label': label, 'confidence': confidence})
                                suffix = ''
                                left, top, right, bottom = cfg.get('roi', [0, 0, 1, 1])
                                if label == 'person' and left <= center[0] <= right and top <= center[1] <= bottom:
                                    visible += 1
                                    observed_positions.append((now, *center, box.id is not None))
                                    if box.id is not None:
                                        key = int(box.id.item())
                                        track = identities.setdefault(key, str(uuid4()))
                                        suffix = ' #'+track[:6]
                                        direction = tracker.observe(key, center, now)
                                        if direction:
                                            queue_full = not self.outbox.add(self.camera_id, generation, {'id': str(uuid4()), 'at': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z'),
                                                            'direction': direction, 'confidence': confidence, 'track': track})
                                        points = np.array([pixel(point) for point in tracker.tracks[key].path], dtype=np.int32)
                                        cv2.polylines(frame, [points], False, (255, 190, 40), 2)
                                cv2.rectangle(frame, (x1, y1), (x2, y2), (60, 230, 150), 2)
                                cv2.putText(frame, f'{label}{suffix} {confidence:.0%}', (x1, max(15, y1-4)),
                                            cv2.FONT_HERSHEY_SIMPLEX, .48, (60, 230, 150), 1)
                            status_label = f'Deteccion y tracking: {inference_ms:.0f} ms'
                            if last_crossing:
                                status_label += ' | ' + last_crossing.capitalize()
                            cv2.rectangle(frame, (0, 0), (w, 19), (18, 25, 36), -1)
                            cv2.putText(frame, status_label, (5, 13), cv2.FONT_HERSHEY_SIMPLEX, .38, (245, 245, 245), 1)
                            ok, output = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 74])
                            encoded = base64.b64encode(output).decode('ascii') if ok else None
                            raw = base64.b64encode(jpeg).decode('ascii')
                            latency = round((monotonic()-frame_time)*1000, 1)
                            processed.append(monotonic())
                            last_process = now
                    # The first packet of a healthy generation follows a captured frame.
                    if (status == 'connected' and epoch == 0) or status in ('connecting', 'retrying'):
                        continue
                    if now-last_send < .33:
                        continue
                    last_send = now
                    pending = self.outbox.batch(self.camera_id, generation)
                    if queue_full:
                        status = 'error'
                    payload = dict(generation=generation, runner=runner, state=status, fps=capture_fps, processing=rate(processed),
                                   latency=min(60000, latency), gpu=utilization(device), engine=engine, visible=visible,
                                   motion=motion and status=='connected', detections=latest[:30], events=list(pending))
                    if encoded and len(encoded) <= 600000 and status == 'connected':
                        payload['jpeg'] = encoded
                        if raw and len(raw)<=600000:
                            payload['raw'] = raw
                    try:
                        response = client.post(path, json=payload)
                        if response.status_code == 409:
                            return
                        if response.is_success:
                            for event in pending:
                                confirmed[event['direction']] += 1
                                last_crossing = event['direction']
                            recent = [point for point in observed_positions if now - point[0] <= 20]
                            coverage = None if not recent else {
                                'x': [round(min(p[1] for p in recent), 2), round(max(p[1] for p in recent), 2)],
                                'y': [round(min(p[2] for p in recent), 2), round(max(p[2] for p in recent), 2)],
                                'muestras_con_seguimiento': sum(p[3] for p in recent),
                            }
                            with HEALTH_LOCK:
                                HEALTH[self.camera_id] = {**{key: payload[key] for key in ('state','engine','fps','processing','visible','latency')},
                                                          'confirmados': len(pending), 'acuse_por_sentido': dict(confirmed), 'cobertura_20s': coverage, 'deteccion_ms': inference_ms, 'ultimo_cruce': last_crossing, 'error_captura': camera.capture_error, 'updated': monotonic()}
                            self.outbox.ack(pending)
                            encoded = None
                            queue_full = False
                    except httpx.HTTPError:
                        pass
        finally:
            camera.stop.set()
            camera.thread.join(timeout=4)


def supervise():
    workers = {}
    outbox = Outbox(os.getenv('SMARTACCESS_VISION_OUTBOX', str(ROOT / '.runtime' / 'outbox.sqlite3')))
    with httpx.Client(base_url=BACKEND, headers={'Authorization': 'Bearer '+TOKEN}, timeout=2, trust_env=False) as client:
        while not STOP.is_set():
            requested = {}
            try:
                response = client.get('/api/vision-worker/config')
                response.raise_for_status()
                requested = {row['id']: row['config'] for row in response.json()}
            except (httpx.HTTPError, ValueError):
                STOP.wait(1)
                continue
            for key, worker in list(workers.items()):
                if requested.get(key) != worker.cfg or not worker.is_alive():
                    worker.stop.set()
                    worker.join(timeout=5)
                    if not worker.is_alive():
                        del workers[key]
            for key, cfg in requested.items():
                if key not in workers:
                    workers[key] = Worker(key, cfg, outbox)
            STOP.wait(1)
    for worker in workers.values():
        worker.stop.set()
    for worker in workers.values():
        worker.join(timeout=6)
    if not any(worker.is_alive() for worker in workers.values()):
        outbox.close()


@asynccontextmanager
async def lifespan(_):
    if len(TOKEN) < 32:
        raise RuntimeError('Configura SMARTACCESS_VISION_TOKEN con al menos 32 caracteres.')
    STOP.clear()
    thread = Thread(target=supervise, daemon=True)
    thread.start()
    yield
    STOP.set()
    thread.join(timeout=10)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get('/salud')
def health():
    with HEALTH_LOCK:
        now = monotonic()
        cameras = {key: {name: value for name, value in data.items() if name != 'updated'}
                   for key, data in HEALTH.items() if now - data['updated'] < 8}
    return {'estado': 'activo', 'modelo': MODEL.is_file(), 'cuda': torch.cuda.is_available(), 'camaras': cameras}
