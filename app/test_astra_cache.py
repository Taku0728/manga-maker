import unittest
from unittest.mock import patch
from pathlib import Path

import astra_cache


class CacheTest(unittest.TestCase):
    @patch.dict('os.environ', MANGA_MAKER_FORK='1')
    def test_private_branches(self) -> None:
        results = [('parent', {}), ('one', dict(cached_input_tokens=42)), ('two', dict(cached_input_tokens=19))]
        with patch.object(astra_cache, '_parent', None), patch.object(astra_cache, 'last_usage', None), \
                patch.object(astra_cache, '_run', side_effect=results) as run:
            first = astra_cache.execute('codex', 'm', 'tmp', {}, '最初の秘密', [])
            second = astra_cache.execute('codex', 'm', 'tmp', {}, '次の秘密', [], schema=Path('s'))
            self.assertEqual((first, second), ('one', 'two'))
            self.assertEqual(run.call_count, 3)
            self.assertNotIn('秘密', str(run.call_args_list[0]))
            self.assertNotIn('最初の秘密', str(run.call_args_list[2]))
            for call in run.call_args_list[1:]:
                self.assertIn('fork parent --ephemeral', ' '.join(call.args[0]))
            self.assertEqual(astra_cache.last_usage['cached'], 19)
