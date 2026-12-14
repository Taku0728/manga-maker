from __future__ import annotations

import json
import socket
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import archive
import art_jobs
import art_review
import studio

PASS = dict(decision='accept', reason='右手で帽子のつばを持っている。', correction='')
RETRY = dict(decision='retry', reason='左手がつばに重なっている。', correction='左の掌を少し下げる。')


class ArtReviewTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.files = [self.root / f'{i}.png' for i in range(4)]
        for i, f in enumerate(self.files):
            f.write_bytes(b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' + bytes([i]))
        self.refs = self.files[3:]
        self.prompt = '作画ツールを呼び出す。\n人物のアップ。\n{"描く内容":"手で帽子をつかむ"}'
        patcher = patch.object(studio, 'ROOT', self.root)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_review_every_attempt_before_import(self) -> None:
        statuses = []

        def judge(prompt: str, schema: dict, *, images: list[Path]) -> dict:
            self.assertNotIn('作画ツールを呼び出す', prompt)
            self.assertIn('手で帽子をつかむ', prompt)
            self.assertEqual(schema, art_review.SCHEMA)
            self.assertEqual(images, [self.files[len(statuses)], *self.refs])
            statuses.append(studio.ART_STATUS)
            self.assertFalse((self.root / '資料庫' / '画像').exists())
            return RETRY if len(statuses) == 1 else PASS

        with patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                patch.object(studio, 'structured', side_effect=judge):
            key = studio.draw_reviewed(self.prompt, self.refs)
        self.assertEqual(draw.call_count, 2)
        self.assertIn('第2案', statuses[1])
        self.assertEqual(studio.ART_STATUS, '')
        self.assertIn(RETRY['correction'], draw.call_args.args[0])
        self.assertEqual(draw.call_args.args[1], self.refs)
        self.assertEqual(archive.image_path(self.root, key).read_bytes(), self.files[1].read_bytes())
        report = json.loads(archive.review_path(self.root, key).read_text(encoding='utf-8'))
        self.assertEqual(report, dict(model=studio.MODEL or 'default', attempts=[RETRY, PASS], previous=None))

    def test_fourth_attempt_passes_with_rewritten_direction(self) -> None:
        reviews = [dict(RETRY, correction=f'手の位置を直した構図{i}') for i in range(3)]
        with patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                patch.object(studio, 'structured', side_effect=reviews + [PASS]) as review:
            key = studio.draw_reviewed(self.prompt, self.refs)
        self.assertEqual(draw.call_count, 4)
        self.assertEqual(review.call_count, 4)
        self.assertEqual(archive.image_path(self.root, key).read_bytes(), self.files[3].read_bytes())
        for i in range(1, 4):
            sent = json.loads(draw.call_args_list[i].args[0].splitlines()[-1])
            self.assertEqual(sent['描く内容'], reviews[i - 1]['correction'])
            self.assertIn('手で帽子をつかむ', review.call_args_list[i].args[0])
        self.assertEqual(studio.ART_STATUS, '')

    def test_stop_during_review(self) -> None:
        def stop(*args: object, **kwargs: object) -> dict:
            self.assertTrue(art_jobs.status('a', stop=True)['active'])
            return PASS

        a, b = socket.socketpair()
        with a, b, art_jobs.running('a', a), patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                patch.object(studio, 'structured', side_effect=stop), self.assertRaises(art_jobs.Stopped):
            studio.draw_reviewed(self.prompt, self.refs)
        self.assertEqual(draw.call_count, 1)
        self.assertFalse((self.root / '資料庫').exists())
        self.assertFalse(art_jobs.status('a')['active'])

    def test_disconnected_tab(self) -> None:
        a, b = socket.socketpair()
        with a, b, art_jobs.running('b', a), patch.object(archive, '_generate_candidate') as draw:
            self.assertFalse(art_jobs.status('a', stop=True)['active'])
            art_jobs.checkpoint()
            b.close()
            with self.assertRaises(art_jobs.Stopped):
                studio.draw_reviewed(self.prompt, self.refs)
            draw.assert_not_called()

    def test_cannot_accept_without_clear_verdict(self) -> None:
        for answer in (None, {}, dict(PASS, decision='unreadable'), dict(PASS, reason=''),
                       dict(PASS, decision=True), dict(PASS, correction='指を直す'), dict(RETRY, correction='')):
            with self.subTest(answer=answer), patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                    patch.object(studio, 'structured', return_value=answer), self.assertRaises(ValueError):
                studio.draw_reviewed(self.prompt, self.refs)
            self.assertEqual(draw.call_count, 1)
        with patch.object(archive, '_generate_candidate', side_effect=self.files), \
                patch.object(studio, 'structured', side_effect=RuntimeError('通信エラー')), \
                self.assertRaisesRegex(RuntimeError, '通信エラー'):
            studio.draw_reviewed(self.prompt, self.refs)
        self.assertFalse((self.root / '資料庫').exists())

    def test_first_pass(self) -> None:
        with patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                patch.object(studio, 'structured', return_value=PASS) as review:
            key = studio.draw_reviewed(self.prompt, [])
        self.assertEqual(draw.call_count, 1)
        self.assertEqual(review.call_args.kwargs['images'], [self.files[0]])
        self.assertEqual(archive.image_path(self.root, key).read_bytes(), self.files[0].read_bytes())

    def test_drift_overrides_accept_and_keeps_the_previous_image(self) -> None:
        key = archive.import_image(self.root, self.files[-1].read_bytes())
        previous = dict(image=key, cut='full', 位置='第2コマ')
        prompt = '作画\n同じ画角\n' + json.dumps(dict(描く内容='同じ画角', 漫画の流れ=dict(比較元=previous)))
        drift = dict(PASS, continuity='drift', comparison='窓が右にずれた。元の位置に戻す。')
        accepted = dict(PASS, continuity='consistent', comparison='窓の位置を保ち、瞼だけを動かした。')
        ref = archive.image_path(self.root, key)
        with patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                patch.object(studio, 'structured', side_effect=[drift, accepted]) as judge:
            output = studio.draw_reviewed(prompt, [ref])
        self.assertEqual(draw.call_count, 2)
        self.assertIn(drift['comparison'], draw.call_args.args[0])
        for i, call in enumerate(judge.call_args_list):
            self.assertEqual(call.kwargs['images'], [self.files[i], ref])
            self.assertEqual(call.args[1], art_review.PAIR_SCHEMA)
            self.assertEqual(draw.call_args_list[i].args[1], [ref])
        report = json.loads(archive.review_path(self.root, output).read_text(encoding='utf-8'))
        self.assertEqual(report['previous'], previous)
        self.assertEqual(report['attempts'][0]['decision'], 'retry')

    def test_comparison_cannot_be_skipped(self) -> None:
        for response in (PASS, dict(PASS, continuity='unreadable', comparison='見えない'),
                         dict(PASS, continuity='consistent', comparison='')):
            with self.subTest(response=response), patch.object(studio, 'structured', return_value=response), \
                    self.assertRaises(ValueError):
                art_review.inspect(self.files[0], self.refs, '', studio.structured, compare=True)

    def test_panel_brief_review_and_replanning(self) -> None:
        ref = archive.import_image(self.root, self.refs[0].read_bytes())
        previous = dict(image=ref, cut='full', 位置='第17コマ')
        paths = [archive.image_path(self.root, ref), self.files[2], self.files[3]]
        material = dict(原稿='ユウは右手で帽子をつかむ。', 今回の瞬間='1/2　手を上げる', 漫画の流れ=dict(比較元=previous), 共通の画風='ペン',
                        必須画像番号=[1, 3], 添付画像の順=['前の絵', '遠景', '画風見本'], 作者の作画指定='袖は白')
        prompt = '資料\n条件\n' + json.dumps(material, ensure_ascii=False)
        first = dict(decision='retry', reason='付け根が逆')
        second = dict(decision='accept', reason='自然な掌')
        verdict = dict(continuity='consistent', comparison='照明は同じ')
        replies = [first, dict(RETRY, **verdict), second,
                   dict(PASS, **verdict, resolution='付け根から親指が伸びている')]
        with patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                patch.object(studio, 'structured', side_effect=replies) as calls:
            output = studio.draw_reviewed(prompt, paths)
        self.assertEqual(draw.call_count, 2)
        self.assertEqual(draw.call_args_list[0].args[1], [paths[0], paths[2]])
        self.assertEqual(draw.call_args_list[1].args[1], [paths[0], paths[2]])
        self.assertIn(RETRY['correction'], draw.call_args.args[0])
        self.assertNotIn(RETRY['correction'], draw.call_args_list[0].args[0])
        self.assertEqual(calls.call_count, 4)
        for call in draw.call_args_list:
            self.assertNotIn('細かい旧指示', call.args[0])
            self.assertIn('ユウは右手で帽子をつかむ。', call.args[0])
            self.assertIn('1/2　手を上げる', call.args[0])
            self.assertIn('袖は白', call.args[0])
        self.assertIn('付け根が逆', calls.call_args_list[3].args[0])
        for n in range(2):
            eye_call, compare = calls.call_args_list[2 * n:2 * n + 2]
            self.assertEqual(eye_call.kwargs['images'], [self.files[n]])
            self.assertEqual(eye_call.kwargs['effort'], 'high')
            self.assertNotIn('付け根が逆', eye_call.args[0])
            self.assertEqual(compare.kwargs['images'], [self.files[n], *paths])
        log = json.loads(archive.review_path(self.root, output).read_text(encoding='utf-8'))
        self.assertEqual(log['attempts'][0]['inspection'], first['reason'])
        self.assertEqual(log['attempts'][1]['inputs'], ['前の絵', '画風見本'])

    def test_bad_eye_cannot_be_overruled(self) -> None:
        eye = dict(decision='retry', reason='指の接続が不自然')
        with patch.object(studio, 'structured', return_value=PASS) as judge, self.assertRaisesRegex(ValueError, '単独'):
            art_review.inspect(self.files[0], [], '', studio.structured, eye=eye)
        self.assertNotIn('accept', judge.call_args.args[1]['properties']['decision']['enum'])

    def test_previous_issue_needs_observation(self) -> None:
        eye = dict(decision='accept', reason='自然')
        with patch.object(studio, 'structured', return_value=dict(PASS, resolution='')), self.assertRaisesRegex(ValueError, '前案'):
            art_review.inspect(self.files[0], [], '', studio.structured, eye=eye, prior='指の接続')

    def test_panel_inspection_errors(self) -> None:
        prompt = '資料\n条件\n' + json.dumps(dict(描く内容='手', 共通の画風='ペン', 必須画像番号=[], 添付画像の順=[]))
        invalid = prompt.replace('[]', '[1]', 1)
        replies = [dict(decision='unreadable', reason='画像なし')]
        with patch.object(archive, '_generate_candidate', side_effect=self.files) as draw, \
                patch.object(studio, 'structured', side_effect=replies):
            with self.assertRaisesRegex(ValueError, '番号'):
                studio.draw_reviewed(invalid, [])
            draw.assert_not_called()
            with self.assertRaisesRegex(ValueError, '画像なし'):
                studio.draw_reviewed(prompt, [])
        self.assertFalse((self.root / '資料庫').exists())

    def test_reload_wait_and_stop(self) -> None:
        from threading import Event
        started, finish = Event(), Event()
        calls = []

        def worker() -> dict:
            calls.append(1)
            art_jobs.checkpoint('照合中')
            started.set()
            finish.wait(5)
            art_jobs.checkpoint()
            return dict(image='採用')

        for stopped in (False, True):
            started.clear()
            finish.clear()
            key = f'更新-{stopped}'
            art_jobs.start(key, worker)
            self.assertTrue(started.wait(2))
            self.assertEqual(art_jobs.wait(key, timeout=0), dict(active=True, message='照合中'))
            with self.assertRaises(ValueError):
                art_jobs.start(key, worker)
            if stopped:
                self.assertTrue(art_jobs.status(key, stop=True)['active'])
            finish.set()
            result = art_jobs.wait(key, timeout=2)
            self.assertEqual(art_jobs.wait(key), result)
            self.assertFalse(result['active'])
            if stopped:
                self.assertTrue(result['stopped'])
            else:
                self.assertEqual(result['result']['image'], '採用')
            art_jobs.received(key)
            with self.assertRaises(ValueError):
                art_jobs.wait(key, timeout=0)
        self.assertEqual(len(calls), 2)
