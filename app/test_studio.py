from io import BytesIO
from types import SimpleNamespace
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import studio


class StudioTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        scenes = root / '場面'
        scenes.mkdir()
        patcher = patch.multiple(studio, ROOT=root, SCENES=scenes)
        patcher.start()
        self.addCleanup(patcher.stop)
        studio.write(root / '共通メモ.md', '共通の秘密')
        self.name = studio.create('一')
        self.state = studio.save(dict(studio.snapshot(self.name),
                                      draft='雨が降る\n\n「えっ」\n晴れる', memo='場面の秘密'))

    def test_thumbnail_cache_and_original(self) -> None:
        source = BytesIO()
        studio.Image.new('RGB', (512, 1024), 'green').save(source, 'PNG')
        key = studio.archive.import_image(studio.ROOT, source.getvalue())
        self.addCleanup(studio.thumbnail.cache_clear)
        handler = studio.Handler.__new__(studio.Handler)
        handler.headers = {'Host': 'localhost'}
        handler.server = SimpleNamespace(address='localhost')
        handler.send_response = Mock()
        handler.send_header = Mock()
        handler.end_headers = Mock()
        handler.send_error = Mock()

        def request(route: str) -> bytes:
            handler.path = f'/{route}/{studio.TOKEN}/{key}'
            handler.wfile = BytesIO()
            handler.do_GET()
            return handler.wfile.getvalue()

        preview = request('thumb')
        with studio.Image.open(BytesIO(preview)) as image:
            self.assertEqual(image.size, (128, 256))
            self.assertEqual(image.format, 'JPEG')
        hits = studio.thumbnail.cache_info().hits
        self.assertEqual(request('thumb'), preview)
        self.assertEqual(studio.thumbnail.cache_info().hits, hits + 1)
        self.assertEqual(request('art'), source.getvalue())
        handler.send_error.assert_not_called()
        self.assertEqual(request('thumb/invalid'), b'')
        handler.send_error.assert_called_once_with(404)

    def test_reader_only_sees_prose(self) -> None:
        with patch.object(studio, 'astra', return_value={'p0': '雨。', 'p2': '「えっ」', 'p3': '晴れ。'}):
            studio.generate(dict(self.state, mode='fill'))
        current = studio.snapshot(self.name)
        self.assertEqual(studio.assemble(current), '雨。\n\n「えっ」\n晴れ。')
        with patch.object(studio, 'astra', return_value={}) as call:
            studio.generate(dict(current, mode='reader'))
            prompt = call.call_args.args[0]
            self.assertNotIn('秘密', prompt)
            self.assertNotIn('雨が降る', prompt)
            self.assertIn('「えっ」', prompt)

    def test_prose_voice(self) -> None:
        for style in ('polish', 'expand'):
            with patch.object(studio, 'astra', return_value={'p0': '雨。', 'p2': '「えっ」', 'p3': '晴れ。'}) as call:
                studio.propose(self.state, 'fill', style=style)
                self.assertIn('原稿の人称と口調を尊重する', call.call_args.args[0])

    def test_stale_result(self) -> None:
        def change_during_generation(prompt: str, fields: list[str]) -> dict[str, str]:
            studio.save(dict(self.state, draft='編集中'))
            return {'p0': '雨。', 'p2': '「えっ」', 'p3': '晴れ。'}

        with patch.object(studio, 'astra', side_effect=change_during_generation):
            self.assertTrue(studio.generate(dict(self.state, mode='fill'))['stale'])
        self.assertIsNone(studio.snapshot(self.name)['last'])
        with self.assertRaises(studio.Conflict):
            studio.save(dict(self.state, draft='古い版'))

    def test_prior_scene_and_history(self) -> None:
        old = studio.publish(dict(self.state, body='旧版'))
        studio.publish(dict(old, body='遠い文' + '近' * 900))
        history = studio.SCENES / self.name / '.履歴'
        self.assertEqual(studio.read(next(history.iterdir())), '旧版')
        studio.save(dict(studio.snapshot(self.name), draft='遠い原稿' + '近' * 900))
        next_scene = studio.snapshot(studio.create('二'))
        self.assertEqual(next_scene['prev'], '近' * 900)

    def test_update_only_new_paragraphs(self) -> None:
        with patch.object(studio, 'astra', return_value={'p0': '雨。', 'p2': '「え？」', 'p3': '晴れ。'}):
            first = studio.generate(dict(self.state, mode='fill', scope='changed'))
        self.assertEqual(first['draft'], self.state['draft'])
        self.assertEqual(studio.assemble(first), '雨。\n\n「え？」\n晴れ。')
        added = studio.save(dict(first, draft=first['draft'] + '\n傘を畳む'))
        with patch.object(studio, 'astra', return_value={'p4': '傘を畳んだ。'}) as call:
            out = studio.generate(dict(added, mode='fill', scope='changed'))
            self.assertEqual(call.call_args.args[1], ['p4'])
            self.assertIn('傘を畳む', call.call_args.args[0])
        self.assertEqual(studio.assemble(out), '雨。\n\n「え？」\n晴れ。\n傘を畳んだ。')
        accepted = studio.save(dict(out, draft=out['draft'].replace('雨が降る', '雨。')))
        self.assertNotIn(None, accepted['preview'])
        revised = studio.save(dict(accepted, draft=accepted['draft'].replace('晴れる', '曇る')))
        self.assertEqual(revised['preview'], ['雨。', '', '「え？」', None, '傘を畳んだ。'])

    def test_append_during_generation(self) -> None:
        def append(prompt: str, fields: list[str]) -> dict[str, str]:
            studio.save(dict(self.state, draft='雨が降る\n\n「あっ」\nもう一行'))
            return {'p0': '雨。', 'p2': '「え？」', 'p3': '晴れ。'}

        with patch.object(studio, 'astra', side_effect=append):
            out = studio.generate(dict(self.state, mode='fill'))
        self.assertEqual(studio.assemble(out), '雨。\n\n「あっ」\nもう一行')
        self.assertEqual(out['preview'], ['雨。', '', None, None])

    def test_memo_change_invalidates_prior(self) -> None:
        with patch.object(studio, 'astra', return_value={'p0': '雨。', 'p2': '「え？」', 'p3': '晴れ。'}):
            first = studio.generate(dict(self.state, mode='fill'))
        changed = studio.save(dict(first, memo='別の場面'))
        self.assertEqual(changed['preview'], [None, '', None, None])

    def test_main_settings_persist(self) -> None:
        for level in ('main', 'panels'):
            comic = dict(level=level, edits='adaptive')
            studio.settings(dict(kind='comic', value=comic))
            self.assertEqual(studio.settings({})['comic'], comic)

    def test_manual_settings_are_independent(self) -> None:
        original = studio.settings({})
        with patch.object(studio, 'astra', side_effect=AssertionError):
            comic = dict(level='script', edits='review')
            prose = dict(scope='selection', style='polish')
            self.assertEqual(studio.settings(dict(kind='comic', value=comic))['prose'], original['prose'])
            studio.settings(dict(kind='prose', value=prose))
            with self.assertRaises(ValueError):
                studio.settings(dict(kind='comic', value=dict(level='other', edits='review')))
            self.assertEqual(studio.settings({}), dict(comic=comic, prose=prose))
            with self.assertRaises(ValueError):
                studio.generate(dict(self.state, mode='fill', automatic=True))

    def test_selected_paragraphs_keep_other_suggestions(self) -> None:
        with patch.object(studio, 'astra', return_value={'p2': '「え？」'}) as call:
            first = studio.generate(dict(self.state, mode='fill', scope='selection', selection=[1, 3], style='polish'))
            self.assertIn('今回は推敲のみ', call.call_args.args[0])
            self.assertEqual(call.call_args.args[1], ['p2'])
        self.assertEqual(first['preview'], [None, '', '「え？」', None])
        with patch.object(studio, 'astra', return_value={'p0': '雨。', 'p3': '晴れ。'}) as call:
            current = studio.generate(dict(first, mode='fill', scope='changed'))
            self.assertEqual(call.call_args.args[1], ['p0', 'p3'])
        self.assertEqual(current['preview'], ['雨。', '', '「え？」', '晴れ。'])
        with patch.object(studio, 'astra', side_effect=AssertionError):
            studio.generate(dict(current, mode='fill', scope='changed'))
            with self.assertRaises(ValueError):
                studio.generate(dict(current, mode='fill', scope='selection', selection=[2, 50]))
