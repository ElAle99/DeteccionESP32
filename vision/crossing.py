from collections import deque
from dataclasses import dataclass, field
from math import hypot


@dataclass
class Track:
    stable: int = 0
    candidate: int = 0
    frames: int = 0
    last: float = 0
    stable_distance: float = 0
    path: deque = field(default_factory=lambda: deque(maxlen=24))


class Crossings:
    """Use stable positions on opposite sides of a finite line segment."""

    def __init__(self, a, b, reverse=False, band=.035, confirmations=3, far_crossing=None):
        self.a, self.b, self.reverse = a, b, reverse
        self.band, self.confirmations = band, confirmations
        self.tracks = {}
        self.far_crossing = far_crossing
        self.dx, self.dy = b[0] - a[0], b[1] - a[1]
        self.length = hypot(self.dx, self.dy)

    def expire(self, now, max_gap=2):
        self.tracks = {key: state for key, state in self.tracks.items() if now - state.last <= max_gap}

    def keep(self, key, point, now):
        """Keep a known identity through a nearby weak observation, without voting."""
        state = self.tracks.get(key)
        if state and state.path and hypot(point[0]-state.path[-1][0], point[1]-state.path[-1][1]) <= .12:
            state.last = now

    def observe(self, key, point, now):
        x, y = point[0] - self.a[0], point[1] - self.a[1]
        side = (self.dx * y - self.dy * x) / self.length
        along = (self.dx * x + self.dy * y) / self.length**2
        state = self.tracks.setdefault(key, Track())
        state.last = now
        state.path.append(point)
        if abs(side) < self.band or not 0 <= along <= 1:
            state.candidate = state.frames = 0
            if not 0 <= along <= 1:
                state.stable = 0
                state.stable_distance = 0
            return None
        candidate = 1 if side > 0 else -1
        state.frames = state.frames + 1 if state.candidate == candidate else 1
        state.candidate = candidate
        distance = abs(side)
        if state.stable == candidate:
            state.stable_distance = distance
            return None
        rapid = (self.far_crossing is not None and state.stable != 0
                 and min(state.stable_distance, distance) >= self.far_crossing)
        if state.frames < self.confirmations and not rapid:
            return None
        previous, state.stable = state.stable, candidate
        state.stable_distance = distance
        if not previous:
            return None
        return 'entrada' if (candidate > 0) != self.reverse else 'salida'
