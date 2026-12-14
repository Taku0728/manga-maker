from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import archive
import assistant_work
import studio
from archive import Data


class DeskTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / '作品'
        (self.root / '場面').mkdir(parents=True)
        archive.write(self.root / '共通メモ.md', '共通')
        patcher = patch.multiple(studio, ROOT=self.root, SCENES=self.root / '場面')
        patcher.start()
        self.addCleanup(patcher.stop)
        self.name = studio.create('雨の広間')
        self.path = self.root / '場面' / self.name / '下書き.md'
        archive.write(self.path, '雨が降る。')
        self.base = archive.import_image(self.root, b'\xff\xd8\xffold')
        self.new = archive.import_image(self.root, b'\xff\xd8\xffnew')
        self.key = self.update('card', '', dict(title='広間', kind='情景', text='雨宿り', look='丸い',
                                                 links={}, label='初版', aliases='', images=[self.base]))['saved']

    def revision(self) -> str:
        return archive.digest(archive.load(self.root))

    def update(self, action: str, key: str, value: Data) -> Data:
        return archive.update(self.root, studio.scenes(),
                              dict(revision=self.revision(), action=action, id=key, value=value))

    def propose(self, mode: str) -> Data:
        self.update('comment', self.key, dict(text='寸法を調べて反映', base=1))
        folder = self.root / '制作ノート'
        folder.mkdir(exist_ok=True)
        archive.write(folder / '設計.md', '幅8m')

        def engine(prompt: str, schema: Data, work: Path, images: list[Path]) -> Data:
            self.assertEqual(images[0].read_bytes(), b'\xff\xd8\xffold')
            self.assertEqual(archive.read(work / '作品/制作ノート/設計.md'), '幅8m')
            self.assertNotEqual(work, self.root.parent)
            return dict(reply='調べました', sources=['作品/制作ノート/設計.md:1'], title='広間',
                        text='雨宿り', look='幅8m', aliases='', hint='広間の寸法を反映', links=[])

        with patch.object(studio, 'structured', side_effect=engine):
            return studio.feedback(dict(id=self.key, base=1, revision=self.revision(), mode=mode, scene=self.name))

    def test_visual_feedback(self) -> None:
        out = self.propose('auto')
        self.assertTrue(out['db']['comments'][self.key][0]['answer']['draw'])
        with patch.object(archive, 'draw', return_value=self.new) as call:
            data = studio.illustrate(dict(id=self.key, index=out['index']))
            self.assertEqual(call.call_args.args[2][0].name, self.base)
            with self.assertRaises(ValueError):
                studio.illustrate(dict(id=self.key, index=out['index']))
            call.assert_called_once()
        db = data['db']
        self.assertEqual(db['comments'][self.key][0]['proposal']['card']['images'], [self.new, self.base])
        self.assertEqual(db['cards'][self.key][0]['images'], [self.base])

    def test_portrait_feedback(self) -> None:
        body = archive.import_image(self.root, b'\xff\xd8\xffbody')
        card = dict(title='ユウ', kind='人物', aliases='', text='', look='黒髪', label='', links={},
                    images=[body, self.base], portraits=dict(face=self.base, body=body))
        key = self.update('card', '', card)['saved']
        self.update('comment', key, dict(text='目の形を修正', base=1))
        reply = dict(reply='修正', sources=[], title='ユウ', text='', look='黒髪', aliases='', hint='目の形', links=[])
        with patch.object(studio, 'structured', return_value=reply) as engine:
            studio.feedback(dict(id=key, base=1, revision=self.revision(), scene=self.name, mode='auto', portraitRole='face'))
            self.assertEqual({p.name for p in engine.call_args.kwargs['images']}, {self.base, body})
        with patch.object(archive, 'draw', return_value=self.new) as draw:
            out = studio.illustrate(dict(id=key, index=0))
            self.assertEqual(draw.call_args.args[2][0].name, self.base)
        proposal = out['db']['comments'][key][0]['proposal']['card']
        self.assertEqual(proposal['portraits'], dict(face=self.new, body=body))
        self.assertEqual(out['db']['cards'][key][0], card)

    def test_text_only(self) -> None:
        self.propose('text')
        with self.assertRaises(ValueError):
            studio.illustrate(dict(id=self.key, index=0))

    def test_retry(self) -> None:
        self.propose('picture')
        with patch.object(archive, 'draw', side_effect=RuntimeError('作画失敗')):
            with self.assertRaises(RuntimeError):
                studio.illustrate(dict(id=self.key, index=0))
        log = archive.load(self.root)['comments'][self.key]
        self.assertEqual(log[0]['proposal']['card']['look'], '幅8m')
        with patch.object(archive, 'draw', return_value=self.new):
            studio.illustrate(dict(id=self.key, index=0))

    def test_changes_and_conflict(self) -> None:
        self.update('comment', self.name, dict(text='原稿を手直し', base=0))

        def revise(prompt: str, schema: Data, work: Path, images: list[Path]) -> Data:
            archive.write(work / '作品/場面' / self.name / '下書き.md', '雨がやんだ。')
            archive.write(work / '作品/制作ノート/案.md', '余韻')
            return dict(reply='改稿案', sources=[], hint='')

        with patch.object(studio, 'structured', side_effect=revise):
            out = studio.feedback(dict(id=self.name, base=0, revision=self.revision()))
        changes = out['db']['comments'][self.name][0]['answer']['files']
        self.assertEqual(archive.read(self.path), '雨が降る。')
        archive.write(self.path, '書き続けた。')
        for i, change in enumerate(changes):
            args = dict(id=self.name, index=0, file=i, revision=self.revision())
            if '下書き' in change['name']:
                with self.assertRaises(archive.Conflict):
                    studio.apply_file(args)
            else:
                studio.apply_file(args)
        self.assertEqual(archive.read(self.path), '書き続けた。')
        self.assertEqual(archive.read(self.root / '制作ノート/案.md'), '余韻')

    def test_copy_art_only_when_draft_matches(self) -> None:
        original = archive.blank(self.name)
        original['track'] = [dict(id='scene', lines=['雨が降る。'])]
        original['pins'] = {self.key: 1}
        original['panels'] = [dict(direction='傘', source='scene', refs=[self.key], caption='', tone='内語',
                                   gap=1, cut='full', selected=0, takes=[dict(image=self.base)], place='below')]
        self.update('scene', self.name, original)
        dest = studio.create('本編')
        file = studio.SCENES / dest / '下書き.md'
        archive.write(file, '晴れた。')
        self.assertFalse(studio.snapshot(dest)['matches'])
        archive.write(file, '雨が降る。\n晴れた。')
        state = studio.snapshot(dest)
        self.assertEqual(state['matches'], [self.name])
        result = studio.inherit(dict(name=dest, version=state['version'], revision=self.revision(), source=self.name))
        self.assertEqual(result['state']['progress']['tail']['lines'], ['晴れた。'])
        self.assertEqual(result['library']['db']['scenes'][dest]['panels'], original['panels'])
        self.assertFalse(result['state']['matches'])

    def test_paths(self) -> None:
        for name in ('../外.md', '作品/執筆室/studio.py', '/private/tmp/外.md', '作品/制作ノート/../../外.md'):
            with self.assertRaises(ValueError):
                assistant_work.safe_document(self.root, name)

    def test_main_only(self) -> None:
        early = '0000_試し書き・冒頭'
        folder = studio.SCENES / early
        folder.mkdir()
        archive.write(folder / '下書き.md', '以前の場面')
        archive.write(folder / 'メモ.md', '')
        self.assertFalse(studio.snapshot(self.name)['prev'])
        self.assertNotIn(early, studio.scenes())
        out = archive.update(self.root, [early, self.name], dict(action='scene', value=dict(archive.blank(early), practice=False),
                                                                 id=early, revision=self.revision()))
        self.assertEqual(out['names'][0], early)
        self.assertEqual(studio.snapshot(self.name)['prev'], '以前の場面')
        self.assertEqual(out['drafts'][early]['count'], 5)
        self.assertEqual(list(archive.search(self.root, studio.scenes(), '以前')), [early])

    def test_large_plan(self) -> None:
        calls = []

        def generate(prompt: str, fields: list[str]) -> Data:
            calls.append(len(fields))
            return {key: '無人の広間' if key.startswith('d') else '∅' for key in fields}

        for count in (30, 50, 101):
            panels = archive.plan(studio.snapshot(self.name), count, generate, False)
            self.assertEqual(len(panels), count)
            self.assertEqual(len(studio.flow.status(dict(panels=panels), '')['missing']), count)
        self.assertLessEqual(max(calls), 24)
