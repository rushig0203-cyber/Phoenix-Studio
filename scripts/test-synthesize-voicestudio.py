"""Verify grouping and speech trimming without loading the voice model."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('speech', Path(__file__).with_name('synthesize-voicestudio.py'))
speech = importlib.util.module_from_spec(spec)
spec.loader.exec_module(speech)


class NarrationPlanTests(unittest.TestCase):
    def read(self, plan):
        with tempfile.TemporaryDirectory() as folder:
            filename = Path(folder) / 'plan.json'
            filename.write_text(json.dumps(plan, ensure_ascii=False), encoding='utf8')
            return speech.read_plan(filename)

    def test_legacy_plan_retains_its_voice_and_one_caption_per_utterance(self):
        plan = self.read({'version': 1, 'language': 'en', 'captions': ['The mouse ran.', 'The lion woke.']})
        self.assertEqual(plan['phraseSizes'], [1, 1])
        self.assertEqual(plan['voice'], 'M1')

    def test_subtitle_breaks_stay_inside_one_complete_utterance(self):
        plan = self.read({'version': 2, 'language': 'hi', 'voice': 'F2', 'captions': ['कौए ने कंकड़ उठाया', 'और घड़े में डाल दिया।'], 'phraseSizes': [2]})
        self.assertEqual(plan['phraseSizes'], [2])
        self.assertEqual(plan['captions'][1], 'और घड़े में डाल दिया।')

    def test_invalid_groups_never_change_the_words_sent_to_the_engine(self):
        base = {'version': 2, 'language': 'en', 'voice': 'M1', 'captions': ['The lion lunged,', 'and the ropes pulled tight.'], 'phraseSizes': [2]}
        for sizes in ([], [1], [3], [0, 2], [True, 1], ['2']):
            with self.subTest(sizes=sizes), self.assertRaises(ValueError):
                self.read({**base, 'phraseSizes': sizes})
        with self.assertRaises(ValueError):
            self.read({**base, 'voice': 'unknown'})

    def test_group_bound_is_on_spoken_text_rather_than_the_individual_captions(self):
        with self.assertRaises(ValueError):
            self.read({'version': 2, 'language': 'en', 'voice': 'M1', 'captions': ['word ' * 30, 'word ' * 31], 'phraseSizes': [2]})


@unittest.skipUnless(importlib.util.find_spec('numpy'), 'Waveform checks need the installed VoiceStudio NumPy runtime')
class SpeechWaveformTests(unittest.TestCase):
    def test_only_edge_silence_is_trimmed(self):
        import numpy as np
        # Keep the sentence's pause at its original length.
        audio = np.concatenate((np.zeros(9000), np.ones(9000) * .03, np.zeros(8000), np.ones(7000) * .02, np.zeros(12000)))
        trimmed, energy = speech.speech_bounds(audio)
        self.assertLess(trimmed.size, audio.size)
        nonzero = np.flatnonzero(trimmed)
        internal = trimmed[nonzero[0]:nonzero[-1] + 1]
        self.assertEqual(np.count_nonzero(internal == 0), 8000)
        self.assertGreater(nonzero[0], .07 * speech.RATE)
        self.assertGreater(trimmed.size - nonzero[-1] - 1, .11 * speech.RATE)
        self.assertGreater(energy.size, 0)

    def test_silent_output_is_never_an_accepted_recording(self):
        import numpy as np
        with self.assertRaises(ValueError):
            speech.speech_bounds(np.zeros(speech.RATE))

    def test_estimated_caption_cuts_retain_measured_start_end_and_order(self):
        import numpy as np
        audio = np.ones(speech.RATE * 4) * .05
        audio[speech.RATE * 2 - 2000:speech.RATE * 2 + 2000] = 0
        audio, energy = speech.speech_bounds(audio)
        cuts = speech.caption_cuts(['The lion lunged,', 'and the ropes pulled tight.'], energy, audio.size)
        self.assertEqual(cuts[0], 0)
        self.assertEqual(cuts[-1], audio.size)
        self.assertTrue(all(b > a for a, b in zip(cuts, cuts[1:])))
        self.assertEqual(audio.size, speech.RATE * 4)


if __name__ == '__main__':
    unittest.main()
