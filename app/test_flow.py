from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import archive
import flow
import studio
from archive import Data


def panel(i: int, name: str) -> Data:
    return dict(through=i, direction=name, caption='', tone='内語', gap=1, refs=['傘'])


def result(*directions: str) -> Data:
    return dict(cards=[dict(title='傘', aliases='雨傘', kind='アイテム', text='傘', look='白', links=[])],
                panels=[panel(i + 1, name) for i, name in enumerate(directions)])


class FlowTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / '場面').mkdir()
        archive.write(self.root / '共通メモ.md', '')
        override = patch.multiple(studio, ROOT=self.root, SCENES=self.root / '場面')
        override.start()
        self.addCleanup(override.stop)
        self.name = studio.create('雨')
        self.serial = 0
        self.edit('傘を開く。\n\n落ちる。')

    def edit(self, draft: str) -> None:
        studio.save(dict(studio.snapshot(self.name), draft=draft))

    def request(self, mode: str) -> Data:
        return dict(name=self.name, mode=mode, version=studio.snapshot(self.name)['version'],
                    revision=archive.digest(archive.load(self.root)))

    def plan(self) -> Data:
        with patch.object(studio, 'structured', return_value=result('開く', '落下')):
            return studio.produce(self.request('plan'))['library']['db']

    def test_original_passage_and_moment(self) -> None:
        db = self.plan()
        x = db['scenes'][self.name]
        p = x['panels'][0]
        job = dict(mode='panel', name=self.name, index=0, direction='古い座標指定', refs={},
                   revision=archive.digest(db))
        state = studio.snapshot(self.name)
        prompt, _ = archive.prepare(self.root, job, state=state)
        data = json.loads(prompt.splitlines()[-1])
        self.assertEqual(data['原稿'], '傘を開く。')
        self.assertNotIn('描く内容', data)
        self.assertNotIn('今回の瞬間', data)
        self.assertNotIn('古い座標指定', prompt)
        p['authorHint'] = '赤い傘'
        x['panels'].insert(1, dict(p, direction='傘が開く'))
        archive.save_db(self.root, db)
        prompt, _ = archive.prepare(self.root, dict(job, revision=archive.digest(db), direction='柄を握る'), state=state)
        data = json.loads(prompt.splitlines()[-1])
        self.assertEqual(data['今回の瞬間'], '1/2　柄を握る')
        self.assertEqual(data['作者の補足'], '赤い傘')

    def test_panel_sequence(self) -> None:
        db = self.plan()
        sample, old, first, second, setting = [
            archive.import_image(self.root, b'\xff\xd8\xff' + bytes([i])) for i in range(5)]
        db['styleImage'] = sample
        archive.save_db(self.root, db)
        with patch.object(archive, 'draw', side_effect=[setting, first, second]) as draw:
            for _ in range(3):
                db = studio.produce(self.request('draw'))['library']['db']
        self.assertEqual(draw.call_args_list[0].args[2], [])
        self.assertEqual([p.name for p in draw.call_args_list[1].args[2]], [sample, setting])
        self.assertEqual([p.name for p in draw.call_args.args[2]], [first, sample, setting])
        self.assertIn('基準画より漫画の流れ', draw.call_args.args[1])
        x = db['scenes'][self.name]
        x['panels'][1]['takes'].insert(0, dict(image=old))
        x['panels'][1].update(selected=1, cut='bottom')
        archive.save_db(self.root, db)
        job = dict(mode='panel', name=self.name, index=0, direction='寄り', refs=x['pins'],
                   revision=archive.digest(db))
        prompt, paths = archive.prepare(self.root, job)
        self.assertEqual([p.name for p in paths], [second, sample, setting])
        self.assertIn('第2コマ・下段', prompt)
        self.assertIn('落下', prompt)
        self.assertEqual(json.loads(prompt.splitlines()[-1])['必須画像番号'], [2, 3])
        x['panels'][0]['refsChosen'] = True
        archive.save_db(self.root, db)
        prompt, _ = archive.prepare(self.root, dict(job, revision=archive.digest(db)))
        self.assertEqual(json.loads(prompt.splitlines()[-1])['必須画像番号'], [2, 3])
        x['panels'][1]['redraw'] = True
        self.assertEqual(archive.panel_context(db, self.name, 0)[1], {})

    def test_panel_order_and_cuts(self) -> None:
        db = self.plan()
        first, last = db['scenes'][self.name]['panels']
        first.update(takes=[dict(image='採用')], cut='top')
        last.update(takes=[dict(image='採用')], cut='middle')
        db['scenes']['0000_仮'] = dict(archive.blank('0000_仮'), panels=[dict(last, takes=[dict(image='仮')])])
        db['scenes']['0002_別'] = dict(archive.blank('0002_別'), panels=[dict(last, takes=[dict(image='別')])])
        db['order'] = ['0002_別', self.name, '0000_仮', '0003_次']
        notes, images = archive.panel_context(db, '0003_次', None)
        self.assertEqual(list(images), ['採用', '別'])
        self.assertIn('上段', images['採用'])
        self.assertIn('中段', images['採用'])
        self.assertEqual(notes['直前'][-1]['演出'], '落下')

    def test_previous_crop_before_later_and_style_images(self) -> None:
        db = self.plan()
        panels = db['scenes'][self.name]['panels']
        panels.extend([dict(panels[1]) for _ in range(3)])
        prior, after = [archive.import_image(self.root, b'\xff\xd8\xff' + tag) for tag in (b'prev', b'next')]
        panels[0].update(takes=[dict(image=prior)], cut='middle')
        panels.append(dict(panels[-1], takes=[dict(image=after)]))
        archive.save_db(self.root, db)
        job = dict(mode='panel', name=self.name, index=4, direction='目元', refs={}, revision=archive.digest(db))
        with patch.object(archive, 'visible_art', return_value=self.root / 'crop.png') as crop:
            prompt, paths = archive.prepare(self.root, job)
        self.assertEqual(crop.call_args.args[1]['cut'], 'middle')
        self.assertEqual([f.name for f in paths], ['crop.png', after])
        info = json.loads(prompt.splitlines()[-1])
        self.assertEqual(info['漫画の流れ']['比較元']['間の未作画数'], 3)

    def test_earlier_style_across_roughs(self) -> None:
        db = self.plan()
        panels = db['scenes'][self.name]['panels']
        panels.extend([dict(panels[1]) for _ in range(3)])
        panels[0].update(takes=[dict(image='前の画風')])
        panels[1].update(takes=[dict(image='旧版')], redraw=True)
        notes, images = archive.panel_context(db, self.name, 4)
        self.assertEqual(list(images), ['前の画風'])
        self.assertEqual(len(notes['直前']), 3)

    def test_previous_take_changed_while_drawing(self) -> None:
        self.plan()
        image = archive.import_image(self.root, b'\xff\xd8\xffpanel')
        with patch.object(archive, 'draw', return_value=image):
            for _ in range(2):
                studio.produce(self.request('draw'))

        def change_previous(*args: object) -> str:
            db = archive.load(self.root)
            db['scenes'][self.name]['panels'][0]['cut'] = 'top'
            archive.save_db(self.root, db)
            return image

        with patch.object(archive, 'draw', side_effect=change_previous):
            self.assertEqual(studio.produce(self.request('draw')), dict(detached=image))

    def test_panel_reference_images_are_local(self) -> None:
        db = self.plan()
        image, output = [archive.import_image(self.root, b'\xff\xd8\xff' + tag) for tag in (b'ref', b'draw')]
        x = db['scenes'][self.name]
        first = x['panels'][0]
        first.update(refs=[], refsChosen=True, extraImages=[image])
        archive.validate_scene(self.root, db, x)
        archive.save_db(self.root, db)
        with patch.object(archive, 'draw', return_value=output) as draw:
            out = studio.produce(dict(self.request('draw'), level='panels'))
        self.assertEqual([p.name for p in draw.call_args.args[2]], [image])
        current = out['library']['db']
        scene = current['scenes'][self.name]
        self.assertEqual(current['cards'], db['cards'])
        self.assertEqual(scene['pins'], x['pins'])
        self.assertEqual(scene['panels'][1], x['panels'][1])
        self.assertIn(image, scene['panels'][0]['takes'][0]['signature'])
        scene['panels'][0].pop('extraImages')
        archive.save_db(self.root, current)
        job = dict(name=self.name, mode='panel', index=0, refs={}, direction='雨', revision=archive.digest(current))
        self.assertFalse(archive.prepare(self.root, job)[1])
        self.assertTrue(archive.image_path(self.root, image).exists())

    def test_reference_image_change_while_drawing(self) -> None:
        db = self.plan()
        scene = db['scenes'][self.name]
        ref, other = [archive.import_image(self.root, b'\xff\xd8\xff' + tag) for tag in (b'A', b'B')]
        scene['panels'][0].update(refs=[], extraImages=[ref])
        archive.save_db(self.root, db)

        def change(*args: object) -> str:
            scene['panels'][0]['extraImages'] = [other]
            archive.save_db(self.root, db)
            return ref

        with patch.object(archive, 'draw', side_effect=change):
            self.assertEqual(studio.produce(self.request('draw')), dict(detached=ref))

    def test_panel_images_limit_before_draw(self) -> None:
        db = self.plan()
        p = db['scenes'][self.name]['panels'][0]
        images = [archive.import_image(self.root, b'\xff\xd8\xff' + bytes([i])) for i in range(9)]
        p.update(refs=[], extraImages=images)
        archive.save_db(self.root, db)
        with patch.object(archive, 'draw') as draw, self.assertRaisesRegex(ValueError, '第1コマ.*9枚'):
            studio.produce(self.request('draw'))
        draw.assert_not_called()

    def test_panels_only_never_generates_references(self) -> None:
        db = self.plan()
        with patch.object(archive, 'draw') as draw, patch.object(studio, 'structured') as generate:
            for level in ('main', 'panels'):
                with self.assertRaisesRegex(ValueError, '第1コマ.*傘.*基準画'):
                    studio.produce(dict(self.request('draw'), level=level))
                for mode in ('materials', 'reference'):
                    with self.assertRaises(ValueError):
                        studio.produce(dict(self.request(mode), level=level))
            with self.assertRaises(ValueError):
                studio.produce(dict(self.request('extend'), level='panels'))
            draw.assert_not_called()
            generate.assert_not_called()
        self.assertEqual(archive.load(self.root), db)

    def test_panels_only_uses_existing_storyboard(self) -> None:
        self.plan()
        before = self.paint_all()
        db = archive.load(self.root)
        db['scenes'][self.name]['panels'][1]['redraw'] = True
        archive.save_db(self.root, db)
        self.edit('傘を開く。\n落ちる。\n立つ。')
        image = archive.import_image(self.root, b'\xff\xd8\xffagain')
        with patch.object(archive, 'draw', return_value=image) as draw, patch.object(studio, 'structured') as generate:
            out = studio.produce(dict(self.request('draw'), level='panels'))
            generate.assert_not_called()
            draw.assert_called_once()
            with self.assertRaisesRegex(ValueError, '作画待ち'):
                studio.produce(dict(self.request('draw'), level='panels'))
        updated = out['library']['db']
        x = updated['scenes'][self.name]
        self.assertEqual(updated['cards'], db['cards'])
        self.assertEqual(x['pins'], before['pins'])
        self.assertEqual(x['track'], before['track'])
        self.assertEqual(x['panels'][0], before['panels'][0])
        self.assertEqual(x['panels'][1]['takes'][0], before['panels'][1]['takes'][0])
        self.assertEqual(x['panels'][1]['takes'][1]['image'], image)
        self.assertEqual(out['state']['progress']['tail']['lines'], ['立つ。'])

    def test_main_only_continues_without_new_materials(self) -> None:
        self.plan()
        before = self.paint_all()
        self.edit('傘を開く。\n落ちる。\n立つ。')
        db = archive.load(self.root)
        raw = dict(panels=[panel(1, '立つ')], mergeThrough=0, revisions=[])
        with patch.object(studio, 'structured', return_value=raw) as generate:
            planned = studio.produce(dict(self.request('extend'), level='main'))
            self.assertNotIn('cards', generate.call_args.args[1]['properties'])
        self.assertEqual(planned['state']['progress']['missing'], [2])
        image = archive.import_image(self.root, b'\xff\xd8\xffnew')
        with patch.object(archive, 'draw', return_value=image) as draw:
            out = studio.produce(dict(self.request('draw'), level='main'))
        self.assertIn('立つ', draw.call_args.args[1])
        updated = out['library']['db']
        self.assertEqual(updated['cards'], db['cards'])
        x = updated['scenes'][self.name]
        self.assertEqual(x['pins'], before['pins'])
        self.assertEqual(x['panels'][:2], before['panels'])
        self.assertFalse(out['state']['progress']['missing'])

    def test_main_only_rejects_new_or_unpinned_cards(self) -> None:
        self.plan()
        self.paint_all()
        self.edit('傘を開く。\n落ちる。\n猫。')
        db = archive.load(self.root)
        card = next(iter(db['cards'].values()))[0]
        db['cards']['cat'] = [dict(card, title='猫', aliases='')]
        archive.save_db(self.root, db)
        raw = dict(panels=[dict(panel(1, '猫'), refs=['猫'])], mergeThrough=0, revisions=[])
        for response in (dict(raw, cards=[card]), raw):
            with patch.object(studio, 'structured', return_value=response), self.assertRaises(ValueError):
                studio.produce(dict(self.request('extend'), level='main'))
            self.assertEqual(archive.load(self.root), db)

    def redesign(self) -> Data:
        return dict(direction='地面から見上げ、黒い傘の内側に寄る。', caption='……', tone='台詞',
                    gap=2, place='above', refs=[], reason='次の落下まで間を空ける。')

    def test_redraw_reads_latest_text_and_neighbors(self) -> None:
        self.plan()
        old = self.paint_all()
        db = archive.load(self.root)
        x = db['scenes'][self.name]
        next_image = archive.import_image(self.root, b'\xff\xd8\xffneighbor')
        second = x['panels'][1]
        second['takes'].append(dict(image=next_image, cut='full'))
        second.update(selected=1, direction='右へ舞う', caption='風だ')
        archive.save_db(self.root, db)
        self.edit('☔️黒い傘を開く。\n落ちる。\n目を閉じた。')
        image = archive.import_image(self.root, b'\xff\xd8\xffrepaint')
        with patch.object(studio, 'structured', return_value=self.redesign()) as generate, \
                patch.object(archive, 'draw', return_value=image) as draw:
            out = studio.produce(dict(self.request('redraw'), index=0))
        params = json.loads(generate.call_args.args[0].splitlines()[-1])
        self.assertIn(archive.COMIC_TEXT, generate.call_args.args[0])
        self.assertEqual(params['最新の場面本文'], studio.snapshot(self.name)['draft'])
        self.assertEqual(params['現在']['対象原稿'], '☔️黒い傘を開く。')
        self.assertIn('-傘を開く。', params['ネーム化済みの本文からの差分'])
        diff = str(params['前回の記録との違い'])
        self.assertIn('落下', diff)
        self.assertIn('右へ舞う', diff)
        self.assertIn(next_image, diff)
        self.assertIn(next_image, [p.name for p in generate.call_args.kwargs['images']])
        self.assertIn(next_image, [p.name for p in draw.call_args.args[2]])
        self.assertNotIn(self.redesign()['direction'], draw.call_args.args[1])
        self.assertEqual(json.loads(draw.call_args.args[1].splitlines()[-1])['原稿'], '☔️黒い傘を開く。')
        new = out['library']['db']['scenes'][self.name]
        self.assertEqual(new['panels'][1], second)
        self.assertEqual(new['retired'][-1][0], old['panels'][0])
        updated = new['panels'][0]
        for key in ('direction', 'caption', 'tone', 'gap', 'place', 'refs'):
            self.assertEqual(updated[key], self.redesign()[key])
        self.assertEqual(updated['selected'], 1)
        self.assertEqual(updated['takes'][0], old['panels'][0]['takes'][0])
        self.assertEqual(updated['takes'][1]['image'], image)

    def test_redraw_note_belongs_to_one_take(self) -> None:
        self.plan()
        old = self.paint_all()
        note = '構図を維持。\n傘の縁だけ明るく。'
        image = archive.import_image(self.root, b'\xff\xd8\xffnote')
        designs = [self.redesign(), dict(self.redesign(), direction='傘の縁を捉える。')]
        with patch.object(studio, 'structured', side_effect=designs) as generate, \
                patch.object(archive, 'draw', return_value=image) as draw:
            with self.assertRaisesRegex(ValueError, '指示・コメント'):
                studio.produce(dict(self.request('redraw'), index=0, redrawNote=['文字列ではない']))
            generate.assert_not_called()
            out = studio.produce(dict(self.request('redraw'), index=0, redrawNote=' ' + note + ' '))
            self.assertTrue(out['library']['redrawNotes'])
            params = json.loads(generate.call_args.args[0].splitlines()[-1])
            self.assertEqual(params['今回の作者の指示・コメント'], note)
            self.assertIn(note, json.loads(draw.call_args.args[1].splitlines()[-1]).values())
            scene = archive.load(self.root)['scenes'][self.name]
            self.assertEqual(scene['panels'][1], old['panels'][1])
            p = scene['panels'][0]
            self.assertEqual(p['takes'][-1]['redrawNote'], note)
            self.assertNotIn('redrawNote', p['takes'][0])
            self.assertNotIn(note, p['caption'] + p['direction'])
            self.assertNotIn(note, str(p['takes'][-1]['redrawContext']))
            again = studio.produce(dict(self.request('redraw'), index=0, redrawNote='　'))
            self.assertNotIn('傘の縁だけ明るく', generate.call_args.args[0])
            self.assertNotIn('傘の縁だけ明るく', draw.call_args.args[1])
            takes = again['library']['db']['scenes'][self.name]['panels'][0]['takes']
            self.assertNotIn('redrawNote', takes[-1])
            self.assertEqual(takes[-2]['redrawNote'], note)

    def test_failed_image_review_keeps_selected_panel(self) -> None:
        self.plan()
        original = self.paint_all()
        p = original['panels'][0]
        candidate = archive.image_path(self.root, p['takes'][p['selected']]['image'])
        retry = dict(decision='retry', reason='指が重なる。', correction='指を離す。')
        eye = dict(decision='retry', reason='指の接続がおかしい。')
        again = dict(retry, resolution='指がまだつながっている。')
        replies = [self.redesign(), eye, retry, eye, again, eye, again, eye, RuntimeError('審査中断')]
        with patch.object(studio, 'structured', side_effect=replies) as judge, \
                patch.object(archive, '_generate_candidate', return_value=candidate) as draw, \
                self.assertRaisesRegex(RuntimeError, '審査中断'):
            studio.produce(dict(self.request('redraw'), index=0, redrawNote='目線はそのまま。'))
        self.assertEqual(archive.load(self.root)['scenes'][self.name], original)
        self.assertEqual(draw.call_count, 4)
        for call in judge.call_args_list[1::2]:
            self.assertEqual(call.kwargs['images'], [candidate])
            self.assertNotIn('目線はそのまま。', call.args[0])
        for call in judge.call_args_list[2::2]:
            self.assertEqual(call.kwargs['images'][0], candidate)
            self.assertIn('目線はそのまま。', call.args[0])

    def test_redraw_fixed_refs_and_old_history(self) -> None:
        self.plan()
        self.paint_all()
        db = archive.load(self.root)
        x = db['scenes'][self.name]
        p = x['panels'][1]
        p['takes'][0].pop('redrawContext')
        p['refsChosen'] = True
        archive.save_db(self.root, db)
        x['panels'][0]['direction'] = '前のコマの変更'
        archive.save_db(self.root, db)
        image = archive.import_image(self.root, b'\xff\xd8\xffrepaint')
        with patch.object(studio, 'structured', return_value=self.redesign()) as generate, \
                patch.object(archive, 'draw', return_value=image) as draw:
            out = studio.produce(dict(self.request('redraw'), index=1))
        previous = archive.image_path(self.root, x['panels'][0]['takes'][0]['image'])
        self.assertEqual(generate.call_args.kwargs['images'][0], previous)
        self.assertEqual(draw.call_args.args[2][0], previous)
        self.assertIn('直前のコマ', json.loads(draw.call_args.args[1].splitlines()[-1])['添付画像の順'][0])
        self.assertNotIn('refs', generate.call_args.args[1]['properties'])
        params = json.loads(generate.call_args.args[0].splitlines()[-1])
        self.assertIn('前のコマの変更', str(params['前回の記録との違い']))
        self.assertEqual(out['library']['db']['scenes'][self.name]['panels'][1]['refs'], p['refs'])

    def test_redraw_stale_before_and_after_drawing(self) -> None:
        self.plan()
        old = self.paint_all()
        image = archive.import_image(self.root, b'\xff\xd8\xfforphan')

        def change(*args: object, **kwargs: object) -> Data:
            self.edit('書き換える。')
            return self.redesign()

        def switch(*args: object) -> str:
            db = archive.load(self.root)
            db['scenes'][self.name]['panels'][1]['caption'] = '変化'
            archive.save_db(self.root, db)
            return image

        job = dict(self.request('redraw'), index=0)
        with patch.object(studio, 'structured', side_effect=change), patch.object(archive, 'draw') as draw:
            with self.assertRaises(archive.Conflict):
                studio.produce(job)
            draw.assert_not_called()
        with patch.object(studio, 'structured', return_value=self.redesign()), patch.object(archive, 'draw', side_effect=switch):
            self.assertEqual(studio.produce(dict(self.request('redraw'), index=0))['detached'], image)
        x = archive.load(self.root)['scenes'][self.name]
        self.assertEqual(x['panels'][0], old['panels'][0])
        self.assertEqual(x['panels'][1]['caption'], '変化')

    def test_redraw_in_main_batch(self) -> None:
        self.plan()
        self.paint_all()
        db = archive.load(self.root)
        db['scenes'][self.name]['panels'][1]['redraw'] = True
        archive.save_db(self.root, db)
        state = studio.snapshot(self.name)
        batch = {k: state[k] for k in ('draft', 'memo', 'prev')}
        image = archive.import_image(self.root, b'\xff\xd8\xffnew')
        with patch.object(studio, 'structured', return_value=self.redesign()) as generate, \
                patch.object(archive, 'draw', return_value=image):
            out = studio.produce(dict(self.request('draw'), level='main', batch=batch))
        generate.assert_called_once()
        self.assertFalse(out['batch']['progress']['missing'])
        self.assertEqual(out['library']['db']['scenes'][self.name]['panels'][1]['direction'], self.redesign()['direction'])


    def lock_image(self, index: int, enabled: bool = True) -> Data:
        return archive.update(self.root, studio.scenes(), dict(
            action='keepImage', id=self.name, value=dict(index=index, enabled=enabled),
            revision=archive.digest(archive.load(self.root))))['db']['scenes'][self.name]

    def test_keep_image_after_edit_and_unlock(self) -> None:
        self.plan()
        with self.assertRaisesRegex(ValueError, '固定'):
            self.lock_image(0)
        old = self.paint_all()
        self.edit('空を見上げた。\n落ちる。')
        self.lock_image(0)
        raw = dict(panels=[dict(panel(1, '変えない'), keepNumber=1, caption='雨だ', tone='台詞', gap=2)])
        with patch.object(studio, 'structured', return_value=raw) as generate, patch.object(archive, 'draw') as draw:
            out = studio.produce(dict(self.request('revise'), level='main'))
            self.assertIn('keepNumber', generate.call_args.args[1]['properties']['panels']['items']['properties'])
            self.assertFalse(out['state']['progress']['missing'])
            p = out['library']['db']['scenes'][self.name]['panels'][0]
            self.assertTrue(p['keepImage'])
            for k in ('direction', 'takes', 'selected', 'cut', 'refs'):
                self.assertEqual(p[k], old['panels'][0][k])
            self.assertEqual((p['caption'], p['tone'], p['gap']), ('雨だ', '台詞', 2))
            with self.assertRaisesRegex(ValueError, '絵を固定'):
                studio.produce(dict(self.request('redraw'), index=0))
            draw.assert_not_called()
            generate.assert_called_once()
        x = self.lock_image(0, False)
        self.assertFalse(x['panels'][0].get('keepImage'))
        self.edit('見上げる。\n落ちる。')
        with patch.object(studio, 'structured', return_value=result('見上げる')):
            out = studio.produce(self.request('revise'))
        self.assertEqual(out['state']['progress']['missing'], [0])

    def test_keep_middle_image_and_reassign_text(self) -> None:
        self.plan()
        old = self.paint_all()
        self.lock_image(1)
        self.edit('同じ原稿。')
        changed = dict(panels=[dict(panel(1, '新しい絵'), keepNumber=0),
                               dict(panel(1, '間'), keepNumber=0),
                               dict(panel(1, '維持'), keepNumber=2)])
        with patch.object(studio, 'structured', return_value=changed):
            out = studio.produce(dict(self.request('revise'), level='main'))
        x = out['library']['db']['scenes'][self.name]
        self.assertEqual(x['panels'][2]['takes'], old['panels'][1]['takes'])
        self.assertEqual(x['panels'][0]['takes'], old['panels'][0]['takes'])
        self.assertFalse(x['panels'][1]['takes'])
        self.assertEqual(out['state']['progress']['missing'], [0, 1])
        self.assertEqual(len({p['source'] for p in x['panels']}), 1)
        self.edit('')
        with patch.object(studio, 'structured') as generate:
            out = studio.produce(self.request('revise'))
            generate.assert_not_called()
        x = out['library']['db']['scenes'][self.name]
        self.assertEqual(len(x['panels']), 1)
        self.assertNotIn('source', x['panels'][0])
        self.assertEqual(x['panels'][0]['takes'], old['panels'][1]['takes'])

    def test_no_invalid_fixed_mapping_or_stale_review(self) -> None:
        self.plan()
        self.paint_all()
        self.lock_image(0)
        before = self.lock_image(1)
        self.edit('変更。')
        for ids in ([1, 1], [2, 1], [0, 0]):
            raw = dict(cards=[], panels=[dict(panel(1, '修正'), keepNumber=i) for i in ids])
            with patch.object(studio, 'structured', return_value=raw), self.assertRaisesRegex(ValueError, '固定'):
                studio.produce(self.request('review'))
            self.assertEqual(archive.load(self.root)['scenes'][self.name], before)
        raw = dict(cards=[], panels=[dict(panel(1, '修正'), keepNumber=i) for i in [1, 2]])
        with patch.object(studio, 'structured', return_value=raw):
            studio.produce(self.request('review'))
        self.assertNotIn('review', self.lock_image(1, False))

    def test_keep_after_redraw_is_queued(self) -> None:
        self.plan()
        self.paint_all()
        self.edit('傘を開く。\n修正。')
        with patch.object(studio, 'structured', return_value=result('変更')):
            studio.produce(self.request('revise'))
        x = self.lock_image(1)
        self.assertFalse(x['panels'][1].get('redraw'))
        self.assertEqual(studio.snapshot(self.name)['progress']['missing'], [])
        self.lock_image(1, False)
        self.assertEqual(studio.snapshot(self.name)['progress']['missing'], [1])

    def test_keep_during_redraw(self) -> None:
        self.plan()
        before = self.paint_all()
        image = archive.import_image(self.root, b'\xff\xd8\xffdetached')

        def lock(*args: object) -> str:
            self.lock_image(0)
            return image

        with patch.object(studio, 'structured', return_value=self.redesign()), \
                patch.object(archive, 'draw', side_effect=lock):
            out = studio.produce(dict(self.request('redraw'), index=0))
        self.assertEqual(out['detached'], image)
        p = archive.load(self.root)['scenes'][self.name]['panels'][0]
        self.assertTrue(p['keepImage'])
        self.assertEqual(p['takes'], before['panels'][0]['takes'])

    def test_keep_on_extension(self) -> None:
        self.plan()
        old = self.paint_all()
        self.lock_image(0)
        self.edit('傘を開く。\n落ちる。\n雨。')
        change = dict(panel(1, '別の絵'), caption='傘だ', number=1, reason='変更')
        del change['through']
        raw = dict(result('雨'), mergeThrough=0, revisions=[change])
        with patch.object(studio, 'structured', return_value=raw):
            out = studio.produce(self.request('extend'))
        p = out['library']['db']['scenes'][self.name]['panels'][0]
        self.assertEqual(p['takes'], old['panels'][0]['takes'])
        self.assertEqual(p['direction'], old['panels'][0]['direction'])
        self.assertEqual(p['caption'], '傘だ')
        self.assertEqual(out['state']['progress']['missing'], [2])


    def test_append_while_writing(self) -> None:
        def generate(prompt: str, schema: Data) -> Data:
            self.edit('傘を開く。\n落ちる。\nそして。')
            return result('開く', '落下')

        with patch.object(studio, 'structured', side_effect=generate):
            out = studio.produce(self.request('plan'))
        self.assertEqual(out['state']['progress']['tail']['lines'], ['そして。'])
        with patch.object(studio, 'structured', return_value=result('そして')):
            out = studio.produce(self.request('plan'))
        self.assertEqual(len(out['library']['db']['cards']), 1)
        self.assertFalse(out['state']['progress']['tail'])
        with self.assertRaises(ValueError):
            studio.produce(self.request('plan'))

    def test_stale_result(self) -> None:
        def generate(prompt: str, schema: Data) -> Data:
            self.edit('別の出来事')
            return result('開く', '落下')

        with patch.object(studio, 'structured', side_effect=generate):
            self.assertTrue(studio.produce(self.request('plan'))['stale'])
        self.assertFalse(archive.load(self.root)['cards'])

    def test_review_copy_and_images(self) -> None:
        db = self.plan()
        key = next(iter(db['cards']))
        image = archive.import_image(self.root, b'\xff\xd8\xfftest')
        with patch.object(archive, 'draw', return_value=image):
            for _ in range(3):
                db = studio.produce(self.request('draw'))['library']['db']
        self.assertEqual(db['cards'][key][1]['images'], [image])
        x = db['scenes'][self.name]
        self.edit('傘を開く。\n戻る。')
        with patch.object(studio, 'structured', return_value=result('戻る')):
            out = studio.produce(self.request('review'))
        gap = out['state']['progress']['edit']
        self.assertEqual(gap['affected'], [1])
        db = out['library']['db']
        new = db['scenes'][self.name]
        self.assertEqual(new['panels'], x['panels'])
        flow.resolve(new, out['state']['draft'], db, dict(choice='apply', key=gap['key']))
        self.assertEqual(new['panels'][0], x['panels'][0])
        self.assertEqual(new['panels'][1]['takes'], x['panels'][1]['takes'])
        self.assertEqual(new['panels'][1]['direction'], '戻る')
        self.assertEqual(new['retired'][0][0]['direction'], '落下')
        self.assertFalse(flow.status(new, out['state']['draft'])['edit'])

    def test_insert_delete_keep(self) -> None:
        db = self.plan()
        x = db['scenes'][self.name]
        for draft in ['傘を開く。\n追加。\n落ちる。', '落ちる。', '']:
            gap = flow.status(x, draft)['edit']
            self.assertTrue(gap)
            flow.resolve(x, draft, db, dict(key=gap['key'], choice='keep'))
            self.assertFalse(flow.status(x, draft)['edit'])
            archive.validate_scene(self.root, db, x)
        self.assertEqual(len(x['panels']), 2)

    def test_notes_separate_from_facts(self) -> None:
        db = self.plan()
        key = next(iter(db['cards']))
        archive.update(self.root, [self.name], dict(action='comment', id=key, value=dict(base=1, text='非公開の指示'),
                                                    revision=archive.digest(db)))
        req = dict(self.request('text'), id=key, base=1)
        with patch.object(studio, 'structured', return_value=dict(reply='修正', sources=[], title='傘', look='赤', text='傘',
                                                                 aliases='雨傘', hint='赤く', links=[])):
            out = studio.feedback(req)
        updated = out['db']
        self.assertEqual(db['cards'], updated['cards'])
        self.assertNotIn('非公開', studio.snapshot(self.name)['context'])
        prop = updated['comments'][key][0]['proposal']['card']
        self.assertEqual(prop['look'], '赤')
        saved = archive.update(self.root, [self.name], dict(action='card', value=prop, id=key, pin=self.name,
                                                            revision=out['revision']))['db']
        self.assertEqual(saved['scenes'][self.name]['pins'][key], 2)
        self.assertEqual(saved['cards'][key][0]['look'], '白')

    def test_source_ranges(self) -> None:
        x = self.plan()['scenes'][self.name]
        source = x['track'][-1]['id']
        for draft in ['☔️雨。\n傘を開く。\n落ちる。', '🌙。\n落ちる。', '落ちる。']:
            start, end = flow.status(x, draft)['ranges'][source]
            actual = draft.encode('utf-16-le')[2 * start:2 * end].decode('utf-16-le')
            self.assertEqual(actual, '落ちる。')

    def test_edit_while_drawing(self) -> None:
        self.plan()
        image = archive.import_image(self.root, b'\xff\xd8\xffimage')
        with patch.object(archive, 'draw', return_value=image):
            studio.produce(self.request('draw'))

        def update_caption(*args: object) -> str:
            db = archive.load(self.root)
            db['scenes'][self.name]['panels'][0]['caption'] = '待って'
            archive.save_db(self.root, db)
            return image

        with patch.object(archive, 'draw', side_effect=update_caption):
            db = studio.produce(self.request('draw'))['library']['db']
        first = db['scenes'][self.name]['panels'][0]
        self.assertEqual(first['caption'], '待って')
        self.assertEqual(first['takes'][0]['image'], image)

        def change_target(*args: object) -> str:
            db = archive.load(self.root)
            db['scenes'][self.name]['panels'][1]['direction'] = '別の構図'
            archive.save_db(self.root, db)
            return image

        with patch.object(archive, 'draw', side_effect=change_target):
            self.assertEqual(studio.produce(self.request('draw')), dict(detached=image))
        second = archive.load(self.root)['scenes'][self.name]['panels'][1]
        self.assertEqual(second['direction'], '別の構図')
        self.assertFalse(second['takes'])

    def test_comment_during_feedback(self) -> None:
        key = next(iter(self.plan()['cards']))

        def add(text: str) -> None:
            archive.update(self.root, [self.name], dict(self.request(''), action='comment',
                           id=key, value=dict(base=1, text=text)))

        def revise(prompt: str, schema: Data, **kwargs: object) -> Data:
            add('次の指示')
            return dict(reply='修正', sources=[], title='傘', look='赤', text='傘', aliases='雨傘', hint='赤く', links=[])

        add('赤にする')
        with patch.object(studio, 'structured', side_effect=revise):
            db = studio.feedback(dict(self.request('text'), id=key, base=1))['db']
        log = db['comments'][key]
        self.assertEqual(log[0]['proposal']['card']['look'], '赤')
        self.assertEqual(log[1]['text'], '次の指示')
        self.assertNotIn('proposal', log[1])

    def test_different_scene_during_plan(self) -> None:
        other = studio.create('次の場面')

        def edit_second(prompt: str, schema: Data) -> Data:
            db = archive.load(self.root)
            db['scenes'][other] = dict(archive.blank(other), chapter='次の章')
            archive.save_db(self.root, db)
            return result('開く', '落下')

        with patch.object(studio, 'structured', side_effect=edit_second):
            db = studio.produce(self.request('plan'))['library']['db']
        self.assertEqual(db['scenes'][other]['chapter'], '次の章')
        self.assertEqual(len(db['scenes'][self.name]['panels']), 2)

    def test_long_lines(self) -> None:
        text = '夜' * 1200
        self.assertEqual(''.join(flow.units(text)), text)
        self.assertEqual(flow.status(archive.blank(self.name), text)['tail']['lines'], ['夜' * 480])

    def paint_all(self) -> Data:
        while studio.snapshot(self.name)['progress']['missing']:
            image = archive.import_image(self.root, b'\xff\xd8\xff' + str(self.serial).encode())
            self.serial += 1
            with patch.object(archive, 'draw', return_value=image):
                studio.produce(self.request('draw'))
        return archive.load(self.root)['scenes'][self.name]

    def remove_middle(self) -> Data:
        self.edit('傘を開く。\n手を離す。\n落ちる。')
        with patch.object(studio, 'structured', return_value=result('開く', '手', '落下')) as engine:
            studio.produce(self.request('plan'))
            self.assertIn(archive.COMIC_TEXT, engine.call_args.args[0])
        self.paint_all()
        db = archive.load(self.root)
        x = db['scenes'][self.name]
        old = x['panels'].pop(1)
        x['track'][1]['recheck'] = [dict(slot=0, direction=old['direction'], caption=old['caption'])]
        archive.validate_scene(self.root, db, x)
        archive.save_db(self.root, db)
        return x

    def test_recheck_can_leave_gap_closed(self) -> None:
        x = self.remove_middle()
        with patch.object(studio, 'structured', return_value=dict(panels=[])) as engine, \
                patch.object(archive, 'draw') as draw:
            out = studio.produce(dict(self.request('revise'), level='main'))
            draw.assert_not_called()
        prompt = engine.call_args.args[0]
        self.assertIn(archive.COMIC_TEXT, prompt)
        self.assertIn('空配列', prompt)
        self.assertEqual([p.name for p in engine.call_args.kwargs['images']],
                         [p['takes'][0]['image'] for p in x['panels']])
        saved = out['library']['db']['scenes'][self.name]
        self.assertEqual(saved['panels'], x['panels'])
        self.assertNotIn('recheck', saved['track'][1])
        self.assertIsNone(out['state']['progress']['edit'])
        self.assertFalse(out['state']['progress']['missing'])

    def test_recheck_add_only_missing_beat(self) -> None:
        x = self.remove_middle()
        source = x['track'][1]['id']
        extra = dict(after=1, direction='指が柄から離れる', caption='', tone='内語', gap=0, refs=['傘'])
        state = studio.snapshot(self.name)
        batch = {k: state[k] for k in ('draft', 'prev', 'memo')}
        with patch.object(studio, 'structured', return_value=dict(panels=[extra])):
            out = studio.produce(dict(self.request('revise'), level='main', batch=batch))
        self.assertEqual(out['batch']['progress']['revisionPanel'], 1)
        self.assertIsNone(out['batch']['progress']['edit'])
        new = out['library']['db']['scenes'][self.name]['panels']
        self.assertEqual([new[0], new[2]], x['panels'])
        self.assertEqual(new[1]['source'], source)
        self.assertEqual(new[1]['caption'], '')
        self.assertFalse(new[1]['takes'])
        self.assertFalse(self.paint_all()['panels'][1].get('revisionPending'))

    def test_recheck_can_cancel_and_reject_wrong_slot(self) -> None:
        x = self.remove_middle()
        bad = dict(after=2, direction='指', caption='', tone='内語', gap=0, refs=[])
        with patch.object(studio, 'structured', return_value=dict(panels=[bad])), \
                self.assertRaisesRegex(ValueError, '補う位置'):
            studio.produce(self.request('revise'))
        with patch.object(studio, 'structured', return_value=dict(panels=[dict(bad, after=1)])):
            out = studio.produce(self.request('review'))
        self.assertTrue(out['state']['progress']['ready'])
        db = out['library']['db']
        saved = db['scenes'][self.name]
        flow.resolve(saved, out['state']['draft'], db, dict(choice='keep', key=saved['review']['key']))
        self.assertEqual(saved['panels'], x['panels'])
        self.assertEqual(saved['track'][1]['id'], x['track'][1]['id'])
        self.assertIsNone(flow.status(saved, out['state']['draft'])['edit'])

    def test_edited_manuscript_supersedes_recheck(self) -> None:
        self.remove_middle()
        self.edit('傘を開く。\n傘を放る。\n落ちる。')
        with patch.object(studio, 'structured', return_value=result('投げる')) as engine:
            out = studio.produce(self.request('revise'))
            self.assertIn('作者が外したコマ', engine.call_args.args[0])
        self.assertIsNone(out['state']['progress']['edit'])
        self.assertEqual(out['state']['progress']['missing'], [1])

    def test_extend_adjust_only_needed(self) -> None:
        self.plan()
        old = self.paint_all()
        self.edit('傘を開く。\n落ちる。\n風で左に流れる。')
        extra = result('左に流れる')
        change = panel(1, '左に傾いて落ちる')
        del change['through']
        extra['mergeThrough'] = 0
        extra['revisions'] = [dict(change, number=2, reason='風向きに合わせる')]
        with patch.object(studio, 'structured', return_value=extra) as generate:
            status = studio.produce(self.request('extend'))['state']['progress']
        self.assertEqual(status['missing'], [1, 2])
        self.assertIn('同じ場面の既存コマ', generate.call_args.args[0])
        x = self.paint_all()
        self.assertEqual(x['panels'][0], old['panels'][0])
        self.assertEqual(x['retired'][0], [old['panels'][1]])
        self.assertEqual([p['selected'] for p in x['panels']], [0, 1, 0])
        self.assertEqual(x['panels'][1]['takes'][0], old['panels'][1]['takes'][0])
        self.edit('傘を開く。\n落ちる。\n風で左に流れる。\n晴れた。')
        with patch.object(studio, 'structured', return_value=dict(result('晴れ'), mergeThrough=0, revisions=[])):
            new = studio.produce(self.request('extend'))['library']['db']['scenes'][self.name]
        self.assertEqual(x['panels'], new['panels'][:3])

    def test_caption_only_and_invalid_target(self) -> None:
        self.plan()
        old = self.paint_all()
        self.edit('傘を開く。\n落ちる。\n晴天。')
        change = dict(panel(1, '落下'), caption='あっ', number=3, reason='発話の重複')
        del change['through']
        with patch.object(studio, 'structured', return_value=dict(result('晴れ'), mergeThrough=0, revisions=[change])):
            with self.assertRaisesRegex(ValueError, '番号'):
                studio.produce(self.request('extend'))
            self.assertEqual(archive.load(self.root)['scenes'][self.name], old)
            change['number'] = 2
            out = studio.produce(self.request('extend'))
        self.assertEqual(out['state']['progress']['missing'], [2])
        self.assertEqual(out['library']['db']['scenes'][self.name]['panels'][1]['caption'], 'あっ')

    def test_automatic_edit_and_delete(self) -> None:
        self.plan()
        old = self.paint_all()
        self.edit('傘を開く。\n戻る。')
        with patch.object(studio, 'structured', return_value=result('落下')):
            st = studio.produce(self.request('revise'))['state']['progress']
        self.assertIsNone(st['edit'])
        self.assertEqual(st['missing'], [1])
        new = self.paint_all()
        self.assertEqual(new['panels'][0], old['panels'][0])
        self.assertEqual(new['panels'][1]['selected'], 1)
        self.edit('戻る。')
        with patch.object(studio, 'structured', side_effect=AssertionError):
            x = studio.produce(self.request('revise'))['library']['db']['scenes'][self.name]
        self.assertEqual(x['panels'], new['panels'][1:])
        self.assertEqual(x['retired'][-1], old['panels'][:1])

    def test_change_while_drawing(self) -> None:
        self.plan()
        image = archive.import_image(self.root, b'\xff\xd8\xffdraw')
        with patch.object(archive, 'draw', return_value=image):
            studio.produce(self.request('draw'))

        def rewrite(*args: object) -> str:
            self.edit('待つ。\n落ちる。')
            return image

        with patch.object(archive, 'draw', side_effect=rewrite):
            self.assertEqual(studio.produce(self.request('draw')), dict(detached=image, edited=True))
        self.assertFalse(archive.load(self.root)['scenes'][self.name]['panels'][0]['takes'])

    def test_main_priority_after_replan_and_restart(self) -> None:
        self.edit('前。\n中。\n間。\n後。\n終。')
        with patch.object(studio, 'structured', return_value=result('前', '中', '間', '後', '終')):
            studio.produce(self.request('plan'))
        self.paint_all()
        db = archive.load(self.root)
        panels = db['scenes'][self.name]['panels']
        panels[0].update(takes=[], selected=0)
        extra = archive.import_image(self.root, b'\xff\xd8\xffextra')
        panels[1].update(refs=[], refsChosen=True, extraImages=[extra])
        archive.save_db(self.root, db)
        self.edit('前。\n中を修正。\n間。\n後を修正。\n終。\n追記。')
        initial = studio.snapshot(self.name)
        batch = {k: initial[k] for k in ('draft', 'prev', 'memo')}

        def run(mode: str) -> Data:
            return studio.produce(dict(self.request(mode), level='main', batch=batch))

        with self.assertRaises(archive.Conflict):
            run('draw')
        revised = dict(panels=[panel(1, '左'), panel(1, '右')])
        with patch.object(studio, 'structured', return_value=revised):
            first = run('revise')
        self.assertEqual(first['batch']['progress']['revisionPanel'], 1)
        self.assertEqual(first['batch']['progress']['edit']['lines'], ['後を修正。'])
        self.assertEqual(studio.snapshot(self.name)['progress']['revisionPanel'], 1)
        image = archive.import_image(self.root, b'\xff\xd8\xffrevised')
        with patch.object(archive, 'draw', return_value=image), \
                patch.object(studio, 'structured', return_value=self.redesign()) as generate:
            painted = run('draw')
            new = painted['library']['db']['scenes'][self.name]['panels']
            self.assertEqual(new[1]['extraImages'], [extra])
            self.assertEqual(new[1]['refs'], [])
            self.assertNotIn('revisionPending', new[1])
            self.assertFalse(new[0]['takes'])
            self.assertEqual(painted['batch']['progress']['revisionPanel'], 2)
            done = run('draw')
            generate.assert_called_once()
        self.assertIsNone(done['batch']['progress']['revisionPanel'])
        self.assertEqual(done['batch']['progress']['missing'], [0])
        with patch.object(studio, 'structured', return_value=dict(panels=[panel(1, '後半')])):
            later = run('revise')
        self.assertEqual(later['batch']['progress']['revisionPanel'], 4)
        with patch.object(archive, 'draw', return_value=image), \
                patch.object(studio, 'structured', return_value=self.redesign()):
            remaining = run('draw')['batch']['progress']
        self.assertEqual(remaining['missing'], [0])
        self.assertIsNone(remaining['revisionPanel'])
        self.assertEqual(remaining['tail']['lines'], ['追記。'])

    def test_main_long_final_change_keeps_priority(self) -> None:
        self.plan()
        self.edit('\n'.join(['傘を開く。'] + [f'変更{i}。' for i in range(26)]))
        for size in (12, 12, 2):
            progress = studio.snapshot(self.name)['progress']
            self.assertIsNone(progress['tail'])
            raw = dict(panels=[panel(size, '雨')])
            with patch.object(studio, 'structured', return_value=raw):
                studio.produce(dict(self.request('revise'), level='main'))
        progress = studio.snapshot(self.name)['progress']
        self.assertIsNone(progress['edit'])
        self.assertEqual(progress['revisionPanel'], 1)
        self.assertEqual(progress['missing'], [0, 1, 2, 3])
        self.edit(studio.snapshot(self.name)['draft'] + '\n追記。')
        self.assertEqual(studio.snapshot(self.name)['progress']['tail']['lines'], ['追記。'])

    def test_automatic_long_edit(self) -> None:
        self.plan()
        self.edit('\n'.join([f'第{i}段落。' for i in range(55)] + ['落ちる。']))
        for _ in range(5):
            gap = studio.snapshot(self.name)['progress']['edit']
            with patch.object(studio, 'structured', return_value=result(*gap['lines'][:12])):
                out = studio.produce(self.request('revise'))
        self.assertFalse(out['state']['progress']['edit'])
        self.assertEqual(len(out['library']['db']['scenes'][self.name]['panels']), 56)

    def test_person_preparation_and_redraw(self) -> None:
        person = dict(title='ユウ', kind='人物', aliases='', text='', look='黒髪', links=[])
        material = dict(cards=[person], needed=[dict(title='ユウ', visual=True)])
        with patch.object(studio, 'structured', return_value=material):
            out = studio.produce(self.request('materials'))
        self.assertEqual(out['state']['materials']['pendingCount'], 2)
        face, body, first, second, third = [
            archive.import_image(self.root, b'\xff\xd8\xff' + bytes([i])) for i in range(5)]
        with patch.object(archive, 'draw', side_effect=[face, body]) as draw:
            out = studio.produce(self.request('reference'))
            self.assertIn('顔の基準画', draw.call_args.args[1])
            self.assertEqual(out['state']['materials']['pendingCount'], 1)
            out = studio.produce(self.request('reference'))
            self.assertIn('全身の基準画', draw.call_args.args[1])
            self.assertEqual([p.name for p in draw.call_args.args[2]], [face])
        self.assertFalse(out['state']['materials']['pending'])
        key = out['state']['materials']['items'][0]
        versions = out['library']['db']['cards'][key]
        self.assertEqual(versions[-2]['portraits'], dict(face=face))
        self.assertEqual(versions[-1]['portraits'], dict(face=face, body=body))
        raw = dict(cards=[], panels=[dict(panel(2, '顔のアップ'), refs=['ユウ'])])
        with patch.object(studio, 'structured', return_value=raw):
            studio.produce(self.request('plan'))
        with patch.object(archive, 'draw', return_value=first) as draw:
            studio.produce(dict(self.request('draw'), level='panels'))
            self.assertEqual([p.name for p in draw.call_args.args[2]], [face])
        raw = dict(self.redesign(), direction='遠景。小さな後ろ姿。', refs=['ユウ'])
        with patch.object(studio, 'structured', return_value=raw), patch.object(archive, 'draw', return_value=second) as draw:
            out = studio.produce(dict(self.request('redraw'), index=0))
            images = [p.name for p in draw.call_args.args[2]]
            self.assertIn(body, images)
            self.assertNotIn(face, images)
        db = out['library']['db']
        p = db['scenes'][self.name]['panels'][0]
        p.update(refsChosen=True, portraitModes={key: 'both'})
        archive.save_db(self.root, db)
        raw['direction'] = '瞳のアップ'
        with patch.object(studio, 'structured', return_value=raw), patch.object(archive, 'draw', return_value=third) as draw:
            out = studio.produce(dict(self.request('redraw'), index=0))
            self.assertTrue({face, body} <= {p.name for p in draw.call_args.args[2]})
            saved = out['library']['db']['scenes'][self.name]['panels'][0]
            self.assertEqual(json.loads(saved['takes'][-1]['signature'])[-1], {key: 'both'})

    def test_prepare_before_any_panels(self) -> None:
        cards = [dict(result()['cards'][0], title=f'傘{i}', aliases='') for i in range(10)]
        cards[0]['links'] = [dict(target='傘1', label='色違い')]
        material = dict(cards=cards, needed=[dict(title=c['title'], visual=i < 2) for i, c in enumerate(cards)])
        self.edit('雨。\n' + '夜' * 900 + '\n最後に傘。')
        with patch.object(studio, 'structured', return_value=material) as generate:
            out = studio.produce(self.request('materials'))
        self.assertIn('最後に傘。', generate.call_args.args[0])
        self.assertEqual(len(out['state']['materials']['items']), 10)
        with self.assertRaisesRegex(ValueError, '資料準備'):
            studio.produce(dict(self.request('extend'), requireMaterials=True))
        for i in range(2):
            image = archive.import_image(self.root, b'\xff\xd8\xff' + str(i).encode())
            with patch.object(archive, 'draw', return_value=image) as draw:
                out = studio.produce(self.request('reference'))
            self.assertEqual(len(out['state']['materials']['pending']), 1 - i)
            self.assertEqual(len(draw.call_args.args[2]), i)
        x = out['library']['db']['scenes'][self.name]
        self.assertEqual(x['panels'], [])
        self.assertFalse(x.get('track'))
        self.assertEqual(len(x['pins']), 10)
        self.edit('傘0。')
        self.assertFalse(studio.snapshot(self.name)['materials']['scanned'])
        with patch.object(studio, 'structured', return_value=dict(cards=[], needed=[dict(title='傘0', visual=True)])):
            out = studio.produce(self.request('materials'))
        self.assertFalse(out['state']['materials']['pending'])
        self.assertEqual(len(out['library']['db']['cards']), 10)

    def test_stale_preparation(self) -> None:
        def rewrite(prompt: str, schema: Data) -> Data:
            self.edit('晴れ。')
            return dict(cards=result()['cards'], needed=[dict(title='傘', visual=True)])

        with patch.object(studio, 'structured', side_effect=rewrite):
            self.assertTrue(studio.produce(self.request('materials'))['stale'])
        self.assertFalse(archive.load(self.root)['cards'])

    def test_natural_panel_groups(self) -> None:
        self.edit('雨。\n傘。\n白い。\n振り返る。')
        output = dict(cards=result()['cards'], panels=[panel(3, '雨と白い傘'), panel(4, '振り向く'), panel(4, '目元')])
        with patch.object(studio, 'structured', return_value=output):
            studio.produce(self.request('extend'))
        x = self.paint_all()
        self.assertEqual([len(g['lines']) for g in x['track']], [3, 1])
        self.assertEqual(flow.status(x, '雨。\n傘。\n赤い。\n振り返る。')['affected'], [0])
        self.assertEqual(flow.status(x, '雨。\n傘。\n白い。\n笑う。')['affected'], [1, 2])
        self.edit('雨。\n傘。\n白い。\n振り返る。\n目元のアップ。')
        with patch.object(studio, 'structured', return_value=dict(cards=[], panels=[], revisions=[], mergeThrough=1)):
            out = studio.produce(self.request('extend'))
        self.assertEqual(out['library']['db']['scenes'][self.name]['panels'], x['panels'])
        self.assertFalse(out['state']['progress']['tail'])
        self.assertFalse(out['state']['progress']['missing'])
        self.edit('雨。\n傘。\n白い。\n振り返る。\n目を閉じた。')
        self.assertEqual(studio.snapshot(self.name)['progress']['affected'], [1, 2])

    def test_jump_to_rewritten_or_removed_paragraph(self) -> None:
        scene = self.plan()['scenes'][self.name]
        first, last = (g['id'] for g in scene['track'])
        draft = '傘を開く。\n🌙夜になる。'
        positions = flow.status(scene, draft)['ranges']
        start, end = positions[last]
        self.assertEqual(draft.encode('utf-16-le')[2 * start:2 * end].decode('utf-16-le'), '🌙夜になる。')
        self.assertEqual(flow.status(scene, '落ちる。')['ranges'][first], (0, 0))
        self.assertEqual(flow.status(scene, '傘を開く。')['ranges'][last], (5, 5))

    def test_manual_batch_does_not_include_later_text(self) -> None:
        state = studio.snapshot(self.name)
        batch = {k: state[k] for k in ('draft', 'memo', 'prev')}
        self.edit(state['draft'] + '\n実行後の文章。')
        with patch.object(studio, 'structured', return_value=dict(cards=[], needed=[])) as call:
            out = studio.produce(dict(self.request('materials'), batch=batch))
            self.assertNotIn('実行後の文章', call.call_args.args[0])
            self.assertTrue(out['batch']['materials']['scanned'])
            self.assertFalse(out['state']['materials']['scanned'])
        with patch.object(studio, 'structured', return_value=result('開く', '落下')) as call:
            out = studio.produce(dict(self.request('extend'), batch=batch, requireMaterials=True))
            self.assertNotIn('実行後の文章', call.call_args.args[0])
            self.assertIsNone(out['batch']['progress']['tail'])
            self.assertEqual(out['state']['progress']['tail']['lines'], ['実行後の文章。'])
        self.edit('書き直し。')
        with patch.object(studio, 'structured', side_effect=AssertionError):
            with self.assertRaises(studio.Conflict):
                studio.produce(dict(self.request('revise'), batch=batch))

    def test_main_updates_changed_image_without_replacing_fixed_or_losing_history(self) -> None:
        self.plan()
        self.paint_all()
        db = archive.load(self.root)
        first, second = db['scenes'][self.name]['panels']
        first.update(direction='この絵は維持', keepImage=True)
        second['authorHint'] = '白い柄'
        archive.save_db(self.root, db)
        state = studio.snapshot(self.name)
        self.assertEqual(state['progress']['outdated'], [1])
        self.assertEqual(state['progress']['revisionPanel'], 1)
        image = archive.import_image(self.root, b'\xff\xd8\xffnew')
        with patch.object(archive, 'draw', return_value=image), patch.object(studio, 'structured') as plan:
            result = studio.produce(dict(self.request('draw'), level='main'))
        plan.assert_not_called()
        a, b = result['library']['db']['scenes'][self.name]['panels']
        self.assertEqual(a, first)
        self.assertEqual(b['takes'][:-1], second['takes'])
        self.assertEqual(b['takes'][b['selected']]['image'], image)
        self.assertEqual(result['state']['progress']['missing'], [])
        a.pop('keepImage')
        saved = result['library']['db']
        archive.save_db(self.root, saved)
        self.assertEqual(studio.snapshot(self.name)['progress']['missing'], [0])

    def test_outdated_style_and_reference_inputs(self) -> None:
        self.plan()
        self.paint_all()
        db = archive.load(self.root)
        x = db['scenes'][self.name]
        panel = x['panels'][0]
        self.assertFalse(flow.outdated(db, x, panel))
        self.assertFalse(flow.outdated(db, x, dict(panel, caption='文字だけ')))
        for change in (dict(refs=[]), dict(extraImages=['追加']), dict(portraitModes={'人物': 'face'})):
            self.assertTrue(flow.outdated(db, x, dict(panel, **change)))
        self.assertTrue(flow.outdated(dict(db, style='変化'), x, panel))
        self.assertTrue(flow.outdated(dict(db, styleImage='画風'), x, panel))
        key = panel['refs'][0]
        x['pins'][key] += 1
        self.assertTrue(flow.outdated(db, x, panel))
