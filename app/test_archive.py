import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import archive
import studio


class ArchiveTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / '場面').mkdir()
        archive.write(self.root / '共通メモ.md', '共通')
        override = patch.multiple(studio, ROOT=self.root, SCENES=self.root / '場面')
        override.start()
        self.addCleanup(override.stop)
        self.name = studio.create('最初')
        self.info = archive.catalog(self.root, studio.scenes())
        self.person = dict(title='人物A', kind='人物', text='秘密', look='白', aliases='',
                           label='初登場', links={}, images=[])
        self.key = self.update('card', self.person)

    def update(self, action: str, value: object, key: str = '') -> str:
        self.info = archive.update(self.root, studio.scenes(), dict(
            action=action, value=value, id=key, revision=self.info['revision']))
        return self.info['saved']

    def test_portrait_versions_and_limits(self) -> None:
        face, body = [archive.import_image(self.root, b'\xff\xd8\xff' + bytes([i])) for i in range(2)]
        card = dict(self.person, images=[body, face], portraits=dict(face=face, body=body))
        for slots in (dict(face=body, body=body), dict(face='未登録'), dict(head=face)):
            with self.assertRaises(ValueError):
                self.update('card', dict(card, portraits=slots), self.key)
        self.update('card', card, self.key)
        db = self.info['db']
        pins = {self.key: 2}
        self.assertEqual(list(archive.panel_references(db, pins, {}, '静かな立ち姿')), [face, body])
        extra = dict(extraImages=[str(i) for i in range(7)])
        chosen = archive.panel_references(db, pins, extra, '二人で歩く')
        self.assertEqual(len(chosen), 8)
        self.assertIn(face, chosen)
        self.assertNotIn(body, chosen)
        self.assertEqual(archive.portrait_mode('ユウの顔のアップ。遠景にミナの後ろ姿。', 'ユウ'), 'face')
        self.assertEqual(archive.portrait_mode('ユウの顔のアップ。遠景にミナの後ろ姿。', 'ミナ'), 'body')
        forced = dict(portraitModes={self.key: 'body'})
        self.assertEqual(list(archive.panel_references(db, pins, forced, '顔のアップ')), [body])
        self.assertEqual(list(archive.reference_images(dict(self.person, images=[body, face]), 'face')), [body])

    def test_style_image(self) -> None:
        image = archive.import_image(self.root, b'\xff\xd8\xffstyle')
        self.update('style', dict(text='細い線', image=image))
        self.update('style', '細い線と陰影')
        self.assertEqual(self.info['db']['styleImage'], image)
        with self.assertRaises(ValueError):
            self.update('style', dict(text='白黒', image='0' * 64 + '.png'))
        self.update('style', dict(text='白黒', image=''))
        self.assertNotIn('styleImage', self.info['db'])
        self.assertTrue(archive.image_path(self.root, image).is_file())

    def test_pins_and_revisions(self) -> None:
        original = studio.snapshot(self.name)
        scene = archive.blank(self.name)
        scene['pins'][self.key] = 1
        self.update('scene', scene, self.name)
        pinned = studio.snapshot(self.name)
        self.assertNotEqual(pinned['source'], original['source'])
        self.update('card', dict(self.person, look='黒'), self.key)
        same = studio.snapshot(self.name)
        self.assertEqual(same['source'], pinned['source'])
        self.assertIn('白', same['references'])
        self.assertNotIn('黒', same['references'])
        scene['pins'][self.key] = 2
        self.update('scene', scene, self.name)
        self.assertIn('黒', studio.snapshot(self.name)['references'])
        with self.assertRaises(ValueError):
            self.update('scene', dict(scene, pins={self.key: 0}), self.name)

    def test_links_and_conflicts(self) -> None:
        rev = self.info['revision']
        item = dict(self.person, title='外套', kind='アイテム', links={self.key: '持ち主'})
        key = self.update('card', item)
        desc = archive.info(self.info['db'], {key: 1, self.key: 1})
        self.assertEqual(json.loads(desc)[0]['関係']['人物A'], '持ち主')
        self.assertNotIn('人物A', archive.info(self.info['db'], {key: 1}))
        with self.assertRaises(archive.Conflict):
            archive.checked(self.root, dict(revision=rev))
        with self.assertRaises(ValueError):
            self.update('card', dict(item, title='靴', links={'missing': '人'}))

    def test_alternative_plan_selects_refs_per_panel(self) -> None:
        def generate(prompt: str, fields: list[str]) -> dict:
            self.assertIn('r1', fields)
            return dict(d0='視線', t0='∅', r0='1', d1='暗転', t1='∅', r1='∅')

        state = dict(studio.snapshot(self.name), draft='雨', planRefs=[self.key, 'other'])
        panels = archive.plan(state, 2, generate, False)
        self.assertEqual([p['refs'] for p in panels], [[self.key], []])

    def test_art_and_plan(self) -> None:
        def fake(prompt: str, fields: list[str]) -> dict:
            self.assertIn('絵で伝わる', prompt)
            self.assertIn('原稿の人称と口調を尊重する', prompt)
            self.assertIn('全コマ無言', prompt)
            self.assertNotIn('秘密', prompt)
            return dict(d0='雨', t0='∅', d1='空', t1='台詞｜晴れた')

        state = dict(studio.snapshot(self.name), draft='雨上がり')
        panels = archive.plan(state, 2, fake, False)
        self.assertEqual(panels[0]['caption'], '')
        self.assertEqual(panels[1]['caption'], '晴れた')
        with self.assertRaises(ValueError):
            archive.import_image(self.root, b'<html>')
        with self.assertRaises(ValueError):
            archive.image_path(self.root, '../test')

    def test_copy_order_and_prior_text(self) -> None:
        studio.save(dict(studio.snapshot(self.name), draft='新しい原稿'))
        studio.publish(dict(studio.snapshot(self.name), body='採用本文'))
        meta = archive.blank(self.name)
        meta['pins'][self.key] = 1
        self.update('scene', meta, self.name)
        new = studio.duplicate(dict(revision=self.info['revision'], name=self.name, title='複製'))
        self.assertEqual(studio.snapshot(new)['body'], '採用本文')
        self.assertIn('人物A', studio.snapshot(new)['references'])
        self.info = archive.catalog(self.root, studio.scenes())
        self.update('order', [new, self.name])
        self.assertEqual(studio.snapshot(self.name)['prev'], '新しい原稿')

    def test_trash_and_restore_references(self) -> None:
        image = archive.import_image(self.root, b'\xff\xd8\xffart')
        self.update('card', dict(self.person, look='黒', images=[image]), self.key)
        self.update('comment', dict(base=2, text='指示'), self.key)
        other = self.update('card', dict(self.person, title='外套', links={self.key: '持ち主'}))
        self.update('card', dict(self.person, links={other: '衣装'}), self.key)
        x = archive.blank(self.name)
        x['pins'] = {self.key: 2, other: 1}
        x['materials'] = dict(key='原稿', items={self.key: True})
        x['panels'] = [dict(direction='立つ', refs=refs, caption='', tone='内語', gap=1,
                            cut='full', place='below', takes=[dict(image=image)], selected=0)
                       for refs in ([self.key, other], None)]
        self.update('scene', x, self.name)
        before = self.info['db']
        self.update('trash', None, self.key)
        db = self.info['db']
        self.assertNotIn(self.key, db['cards'])
        self.assertNotIn(self.key, db['comments'])
        self.assertEqual(db['cards'][other][0]['links'], {})
        scene = db['scenes'][self.name]
        self.assertEqual(scene['pins'], {other: 1})
        self.assertNotIn(self.key, scene['materials']['items'])
        self.assertEqual(scene['panels'][0]['refs'], [other])
        self.assertIsNone(scene['panels'][1]['refs'])
        self.assertTrue(archive.image_path(self.root, image).is_file())
        self.assertNotIn('人物A', studio.snapshot(self.name)['references'])
        archive.validate_scene(self.root, db, scene)
        self.update('trash', None, other)
        self.update('restore', None, self.key)
        self.assertFalse(self.info['db']['cards'][self.key][-1]['links'])
        self.update('restore', None, other)
        restored = self.info['db']
        for part in ['scenes', 'cards', 'comments']:
            self.assertEqual(before[part], restored[part])
        self.assertEqual(list(restored['scenes'][self.name]['pins']), [self.key, other])

    def test_trash_rejects_stale_changes_and_duplicate_restore(self) -> None:
        revision = self.info['revision']
        self.update('trash', None, self.key)
        with self.assertRaises(archive.Conflict):
            archive.update(self.root, [self.name], dict(action='restore', id=self.key, value=None, revision=revision))
        other = self.update('card', self.person)
        with self.assertRaisesRegex(ValueError, '同名'):
            self.update('restore', None, self.key)
        db = archive.load(self.root)
        self.assertIn(self.key, db['trash'])
        self.assertIn(other, db['cards'])
        self.update('card', dict(self.person, title='別の人'), other)
        self.update('restore', None, self.key)
        self.assertEqual(len(self.info['db']['cards']), 2)

    def test_trash_proposal_and_newer_edits(self) -> None:
        other = self.update('card', dict(self.person, title='帽子'))
        db = self.info['db']
        proposal = dict(self.person, title='帽子', links={self.key: '所有者'})
        db['comments'] = {other: [dict(base=1, proposal=dict(card=proposal))]}
        scene = archive.blank(self.name)
        scene['pins'] = {self.key: 1}
        scene['panels'] = [dict(direction='立つ', refs=[self.key], caption='', tone='内語',
                                gap=1, cut='full', place='below', takes=[], selected=0)]
        scene['review'] = dict(pins={self.key: 1}, cards={})
        db['scenes'][self.name] = scene
        archive.trash_card(db, self.key)
        self.assertFalse(proposal['links'])
        self.assertNotIn('review', scene)
        scene['panels'][0]['direction'] = '走る'
        archive.restore_card(db, self.key)
        self.assertEqual(proposal['links'], {self.key: '所有者'})
        self.assertEqual(scene['panels'][0]['refs'], [])
