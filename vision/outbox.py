import json
import sqlite3
from datetime import datetime, timezone, timedelta
from pathlib import Path
from threading import Lock


class Outbox:
    def __init__(self, path, limit=5000):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('CREATE TABLE IF NOT EXISTS pending (id TEXT PRIMARY KEY, device TEXT, generation TEXT, created TEXT, payload TEXT)')
        self.db.execute('CREATE INDEX IF NOT EXISTS pending_device ON pending(device,generation,created)')
        self.limit = limit

    def add(self, device, generation, event):
        with self.lock, self.db:
            self.prune()
            if self.db.execute('SELECT count(*) FROM pending').fetchone()[0] >= self.limit:
                return False
            self.db.execute('INSERT OR IGNORE INTO pending VALUES (?,?,?,?,?)',
                            (event['id'], device, generation, event['at'], json.dumps(event)))
            return True

    def prune(self):
        cutoff = (datetime.now(timezone.utc)-timedelta(days=6)).isoformat().replace('+00:00', 'Z')
        self.db.execute('DELETE FROM pending WHERE created < ?', (cutoff,))

    def batch(self, device, generation):
        with self.lock, self.db:
            self.prune()
            rows = self.db.execute('SELECT payload FROM pending WHERE device=? AND generation=? ORDER BY created,id LIMIT 128',
                                   (device, generation)).fetchall()
            return [json.loads(row[0]) for row in rows]

    def ack(self, events):
        with self.lock, self.db:
            self.db.executemany('DELETE FROM pending WHERE id=?', ((event['id'],) for event in events))

    def close(self):
        self.db.close()
