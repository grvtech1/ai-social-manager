# python -I -m unittest scripts/creator/twin/test_voice_rules.py   (plain Python, no models)
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from voice_rules import choose_take, stretch_tempo  # noqa: E402


class StretchRules(unittest.TestCase):
    def test_hook_is_never_stretched(self):
        self.assertEqual(stretch_tempo(1.8, hook=True, allow_speed_up=True, pace=[2.6, 3.4]), 1.0)

    def test_nothing_is_stretched_by_default(self):
        self.assertEqual(stretch_tempo(1.8, hook=False, allow_speed_up=False, pace=[2.6, 3.4]), 1.0)
        self.assertEqual(stretch_tempo(1.8, hook=False, allow_speed_up=True, pace=None), 1.0, 'no universal target without his own pace')

    def test_opt_in_stretch_is_capped_and_only_below_his_own_pace(self):
        self.assertEqual(stretch_tempo(2.6, hook=False, allow_speed_up=True, pace=[2.6, 3.4]), 1.0)
        self.assertAlmostEqual(stretch_tempo(2.4, hook=False, allow_speed_up=True, pace=[2.6, 3.4]), 2.6 / 2.4)
        self.assertEqual(stretch_tempo(1.0, hook=False, allow_speed_up=True, pace=[2.6, 3.4]), 1.15)


class TakeChoice(unittest.TestCase):
    def take(self, sim, rate, spread=0.0, gap=0.2):
        return {'sim': sim, 'rate': rate, 'spread': spread, 'gap': gap}

    def test_pitch_width_is_not_rewarded(self):
        flat, lively = self.take(0.9, 3.0, spread=2.0), self.take(0.9, 3.0, spread=14.0)
        self.assertEqual(choose_take([lively, flat])['spread'], 14.0)  # tie keeps order, no pitch bonus
        self.assertEqual(choose_take([flat, lively])['spread'], 2.0)

    def test_intelligibility_wins_over_pace(self):
        clear_slow, garbled_on_pace = self.take(0.95, 2.0), self.take(0.80, 3.0)
        self.assertIs(choose_take([garbled_on_pace, clear_slow], pace=[2.6, 3.4]), clear_slow)

    def test_his_pace_range_breaks_near_ties_only_when_known(self):
        slow, natural = self.take(0.92, 1.9), self.take(0.92, 2.9)
        self.assertIs(choose_take([slow, natural], pace=[2.6, 3.4]), natural)
        self.assertIs(choose_take([slow, natural], pace=None), slow, 'no 3.1 words/s target without his own range')


if __name__ == '__main__':
    unittest.main()
