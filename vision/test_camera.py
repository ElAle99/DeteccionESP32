import importlib.util
from time import monotonic, sleep
import unittest
from unittest.mock import patch

AVAILABLE = all(importlib.util.find_spec(name) for name in ('cv2', 'torch', 'httpx', 'fastapi', 'ultralytics'))


@unittest.skipUnless(AVAILABLE, 'Se requiere el entorno virtual de vision')
class CameraTests(unittest.TestCase):
    def test_jpeg_camera_recovers_without_reusing_previous_frame(self):
        import cv2
        import httpx
        import numpy as np
        from service import Camera

        jpeg = cv2.imencode('.jpg', np.zeros((32, 32, 3), dtype=np.uint8))[1].tobytes()
        state = {'available': True}

        def respond(request):
            self.assertEqual(request.url.path, '/frame')
            if not state['available']:
                return httpx.Response(503)
            return httpx.Response(200, headers={'content-type': 'image/jpeg'}, content=jpeg)

        client = httpx.Client(transport=httpx.MockTransport(respond))

        def wait(camera, desired):
            deadline = monotonic()+5
            while monotonic()<deadline:
                frame, status, _ = camera.take()
                if status == desired and (frame or status in ('offline', 'retrying')):
                    return frame
                sleep(.03)
            self.fail(f'La camara no alcanzo el estado {desired}')

        with patch('service.httpx.Client', return_value=client):
            camera = Camera('127.0.0.1', 10)
            try:
                first = wait(camera, 'connected')
                state['available'] = False
                self.assertIsNone(wait(camera, 'retrying'))
                state['available'] = True
                self.assertEqual(wait(camera, 'connected')[0], first[0])
                state['available'] = False
                self.assertIsNone(wait(camera, 'offline'))
                state['available'] = True
                recovered = wait(camera, 'connected')
                self.assertGreater(recovered[0], first[0])
            finally:
                camera.stop.set()
                camera.thread.join(timeout=4)
