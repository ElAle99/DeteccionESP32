import argparse
from pathlib import Path
from statistics import median
from time import perf_counter

import cv2
import torch
from ultralytics import YOLO

parser = argparse.ArgumentParser()
parser.add_argument('image', help='Imagen de prueba autorizada con varias personas y otros objetos.')
parser.add_argument('--cpu', action='store_true')
args = parser.parse_args()
image = cv2.imread(args.image)
if image is None:
    raise SystemExit('No se pudo abrir la imagen de prueba.')
device = 'cpu' if args.cpu or not torch.cuda.is_available() else 0
model = YOLO(str(Path(__file__).with_name('yolo11n.pt')))
options = dict(imgsz=480, device=device, conf=.35, verbose=False)
result = model.predict(image, **options)[0]
people = [box for box in result.boxes if int(box.cls.item()) == 0]
objects = [result.names[int(box.cls.item())] for box in result.boxes if int(box.cls.item()) != 0]
assert len(people) > 1 and objects, (len(people), objects)
person = max(people, key=lambda box: float(box.conf.item()))
x1, y1, x2, y2 = map(int, person.xyxy[0].tolist())
crop = image[max(0, y1-8):y2+8, max(0, x1-8):x2+8]
single = model.predict(crop, classes=[0], **options)[0]
assert len(single.boxes) == 1, len(single.boxes)
times = []
for index in range(26):
    before = perf_counter()
    tracked = model.track(image, persist=True, tracker='bytetrack.yaml', classes=[0], **options)[0]
    if device == 0:
        torch.cuda.synchronize()
    if index >= 6:
        times.append(perf_counter()-before)
assert tracked.boxes.id is not None
print({'device': torch.cuda.get_device_name(0) if device == 0 else 'CPU',
       'people': len(people), 'single': len(single.boxes), 'non_person': sorted(set(objects)),
       'fps': round(len(times)/sum(times), 2), 'median_ms': round(1000*median(times), 2)})
from collections import Counter
import numpy as np
from crossing import Crossings

# Build an authorized synthetic clip by translating the same person crop.
clip_model = YOLO(str(Path(__file__).with_name('yolo11n.pt')))
tracker = Crossings((.15, .55), (.85, .55))
factor = 160 / crop.shape[0]
subject = cv2.resize(crop, None, fx=factor, fy=factor)
height, width = subject.shape[:2]
left = (480-width)//2
trajectory = [35]*6 + list(range(35, 150, 7)) + [150]*6 + list(range(150, 32, -7)) + [35]*6
crossings = Counter()
for frame_index, top in enumerate(trajectory):
    frame = np.full((480, 480, 3), 120, dtype=np.uint8)
    frame[top:top+height, left:left+width] = subject
    boxes = clip_model.track(frame, persist=True, tracker='bytetrack.yaml', classes=[0], **options)[0].boxes
    for box in boxes:
        if box.id is None:
            continue
        x1, _, x2, bottom = map(float, box.xyxy[0].tolist())
        direction = tracker.observe(int(box.id.item()), ((x1+x2)/960, bottom/480), frame_index/12)
        if direction:
            crossings[direction] += 1
assert crossings == {'entrada':1, 'salida':1}, crossings
print('Clip sintetico:', dict(crossings))
