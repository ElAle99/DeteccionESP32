import unittest

from crossing import Crossings


class CrossingTests(unittest.TestCase):
    def setUp(self):
        self.crossings = Crossings((.2, .5), (.8, .5))
        self.now = 0

    def move(self, key, positions, x=.5):
        results = []
        for y in positions:
            self.now += .1
            result = self.crossings.observe(key, (x, y), self.now)
            if result:
                results.append(result)
        return results

    def test_stationary_and_incomplete(self):
        self.assertEqual(self.move(1, [.4]*20+[.48, .52, .56, .49]+[.4]*3), [])

    def test_cross_repeated(self):
        self.assertEqual(self.move(1, [.4]*3+[.50]+[.6]*5+[.4]*4+[.6]*3), ['entrada', 'salida', 'entrada'])

    def test_independent_tracks(self):
        self.assertEqual(self.move(1, [.4]*3), [])
        self.assertEqual(self.move(2, [.6]*3), [])
        self.assertEqual(self.move(1, [.6]*3), ['entrada'])
        self.assertEqual(self.move(2, [.4]*3), ['salida'])

    def test_outside_segment(self):
        self.assertEqual(self.move(1, [.4]*3+[.6]*3, x=.9), [])

    def test_expired_identity_requires_baseline(self):
        self.move(1, [.4]*3)
        self.now += 3
        self.crossings.expire(self.now)
        self.assertEqual(self.move(1, [.6]*3), [])

    def test_lateral_low_fps_requires_two_observations_per_side(self):
        crossings = Crossings((.5, .96), (.5, .4), confirmations=2)
        positions = [.35, .36, .59, .47, .61, .62, .63, .37, .36]
        events = [crossings.observe(1, (x, .72), index/3) for index, x in enumerate(positions)]
        self.assertEqual([x for x in events if x], ['entrada', 'salida'])

    def test_weak_sample_preserves_identity_without_confirming_a_cross(self):
        crossings = Crossings((.5, .96), (.5, .4), confirmations=2)
        self.assertIsNone(crossings.observe(1, (.40, .72), 0))
        self.assertIsNone(crossings.observe(1, (.40, .72), .5))
        crossings.keep(1, (.48, .72), 1.9)
        crossings.expire(2.9)
        self.assertIsNone(crossings.observe(1, (.59, .72), 2.9))
        self.assertEqual(crossings.observe(1, (.60, .72), 3.4), 'entrada')

    def test_exit_with_jpeg_arriving_every_two_seconds(self):
        crossings = Crossings((.5, .96), (.5, .4), confirmations=2)
        events = []
        for now, x in [(0, .65), (2.1, .64), (4.2, .51), (6.3, .38), (8.4, .37)]:
            crossings.expire(now, max_gap=3.6)
            if direction := crossings.observe(1, (x, .72), now):
                events.append(direction)
        self.assertEqual(events, ['salida'])

    def test_clear_exit_with_sparse_frames_keeps_near_line_jitter_unconfirmed(self):
        crossings = Crossings((.5, .96), (.5, .4), confirmations=2, far_crossing=.075)
        for now, x in [(0, .65), (2, .64), (4, .46)]:
            self.assertIsNone(crossings.observe(1, (x, .72), now))
        self.assertEqual(crossings.observe(1, (.40, .72), 6), 'salida')
        self.assertIsNone(crossings.observe(1, (.39, .72), 8))
        self.assertEqual(crossings.observe(1, (.63, .72), 10), 'entrada')

    def test_sparse_cross_does_not_count_a_person_first_seen_on_one_side(self):
        crossings = Crossings((.5, .96), (.5, .4), confirmations=2, far_crossing=.075)
        self.assertIsNone(crossings.observe(1, (.63, .72), 0))
        self.assertIsNone(crossings.observe(1, (.37, .72), 2))

    def test_reversed_direction(self):
        self.crossings = Crossings((.2, .5), (.8, .5), reverse=True)
        self.assertEqual(self.move(1, [.4]*3+[.6]*3), ['salida'])


if __name__ == '__main__':
    unittest.main()
