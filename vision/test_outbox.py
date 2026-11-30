import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from outbox import Outbox


class OutboxTests(unittest.TestCase):
    def test_restart_and_idempotent_ack(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'test.sqlite'
            event = {'id': 'one', 'at': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')}
            first = Outbox(path, limit=2)
            self.assertTrue(first.add('CAM', 'generation', event))
            self.assertTrue(first.add('CAM', 'generation', event))
            first.close()
            second = Outbox(path, limit=2)
            self.assertEqual(second.batch('CAM', 'generation'), [event])
            self.assertEqual(second.batch('CAM', 'other'), [])
            self.assertTrue(second.add('CAM', 'generation', {**event, 'id': 'two'}))
            self.assertFalse(second.add('CAM', 'generation', {**event, 'id': 'three'}))
            second.ack([event])
            second.ack([event])
            self.assertEqual([row['id'] for row in second.batch('CAM', 'generation')], ['two'])
            second.close()
