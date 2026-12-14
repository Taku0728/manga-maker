from __future__ import annotations

from io import BytesIO
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image

import archive
import assistant_work
import astra_cache
import studio


class WorkspaceTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.library = Path(tmp.name).resolve()
        override = patch.multiple(studio, ROOT=studio.ROOT, SCENES=studio.SCENES, TITLE=studio.TITLE)
        override.start()
        self.addCleanup(override.stop)
        studio.setup(self.library, '作品A')

    def test_start_and_reopen(self) -> None:
        self.assertEqual(studio.scenes(), [])
        name = studio.create('第1話')
        state = studio.snapshot(name)
        self.assertEqual(state['draft'], '')
        studio.save(dict(state, draft='風の音がする。'))
        studio.setup(self.library, '作品B')
        self.assertEqual(studio.scenes(), [])
        self.assertEqual(archive.load(studio.ROOT)['cards'], {})
        studio.setup(self.library, '作品A')
        self.assertEqual(studio.snapshot(name)['draft'], '風の音がする。')

    def test_protect_existing_files(self) -> None:
        (self.library / '既存').mkdir()
        existing = self.library / '既存/共通メモ.md'
        existing.write_text('別の文書', encoding='utf-8')
        for invalid in ('../外', '既存', 'NUL', '二/階', '..', '', 'a:b', 'a.'):
            with self.subTest(title=invalid), self.assertRaises(ValueError):
                studio.setup(self.library, invalid)
        with self.assertRaises(ValueError):
            studio.setup(studio.HERE, '作品')
        self.assertEqual(archive.read(existing), '別の文書')

    def test_only_selected_documents(self) -> None:
        root = studio.ROOT
        studio.create('第一章')
        (self.library / '世界').mkdir()
        archive.write(self.library / '世界/別作品.md', '対象外')
        archive.write(root / '個人用.md', '対象外')
        archive.write(root / '制作ノート/構成.md', '対象')
        work = self.library / '作業'
        original = assistant_work.snapshot(root, work, archive.load(root))
        self.assertEqual(set(original), {'作品/共通メモ.md', '作品/制作ノート/構成.md',
                                         '作品/場面/0001_第一章/下書き.md', '作品/場面/0001_第一章/メモ.md'})
        for invalid in ('世界/別作品.md', '作品/制作ノート/../個人用.md', '作品/個人用.md'):
            with self.assertRaises(ValueError):
                assistant_work.safe_document(root, invalid)

    def test_visible_frame(self) -> None:
        image = Image.new('RGB', (206, 300), 'green')
        image.paste('red', (0, 0, 206, 100))
        image.paste('blue', (0, 200, 206, 300))
        raw = BytesIO()
        image.save(raw, 'PNG')
        key = archive.import_image(studio.ROOT, raw.getvalue())
        for cut, color in [('top', (255, 0, 0)), ('middle', (0, 128, 0)), ('bottom', (0, 0, 255))]:
            with Image.open(archive.visible_art(studio.ROOT, dict(image=key, cut=cut))) as crop:
                self.assertEqual(crop.size, (206, 100))
                self.assertEqual(crop.getpixel((0, 0)), color)


class AccountTest(unittest.TestCase):
    def test_login_required(self) -> None:
        for status in ('Not logged in', 'Logged in using an API key'):
            with patch('subprocess.run', return_value=subprocess.CompletedProcess([], 0, '', status)), \
                    patch.object(astra_cache, 'execute') as execute:
                with self.assertRaises(archive.LoginError):
                    studio.structured('テスト', {})
                execute.assert_not_called()
        with patch('subprocess.run', side_effect=FileNotFoundError), self.assertRaises(archive.LoginError):
            archive.chat_env('codex', '.')

    @patch.dict(os.environ, OPENAI_API_KEY='dummy', CODEX_API_KEY='dummy', OPENAI_BASE_URL='dummy',
                CODEX_HOME='user-home', MANGA_MAKER_FORK='0')
    def test_current_account_only(self) -> None:
        status = subprocess.CompletedProcess([], 0, '', 'Logged in using ChatGPT')
        with patch('subprocess.run', return_value=status) as run:
            env = archive.chat_env('codex', '.')
            self.assertEqual(run.call_args.args[0], ['codex', 'login', 'status'])
            self.assertEqual(run.call_args.kwargs['env'], env)
            self.assertEqual(env['CODEX_HOME'], 'user-home')
            for key in ('OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY'):
                self.assertNotIn(key, env)
        with patch.object(astra_cache, '_run', return_value=('one', {})) as run, \
                patch.object(astra_cache, 'last_usage', None):
            astra_cache.execute('codex', '', '.', env, '原稿', [])
            command = run.call_args.args[0]
            self.assertIn('--ephemeral', command)
            self.assertIn('--ignore-user-config', command)
            self.assertNotIn('-m', command)
            self.assertNotIn('fork', command)
            self.assertEqual(astra_cache.model_args('my-model'), ['-m', 'my-model'])

    @patch.dict(os.environ, MANGA_MAKER_FORK='0')
    def test_generated_images_follow_the_logged_in_user(self) -> None:
        thread = '01234567-89ab-cdef-0123-456789abcdef'
        login = subprocess.CompletedProcess([], 0, '', 'Logged in using ChatGPT')
        events = '{"type":"thread.started","thread_id":"' + thread + '"}\n{"type":"turn.completed"}'
        reply = subprocess.CompletedProcess([], 0, events, '')
        with TemporaryDirectory() as tmp, patch.object(astra_cache, 'last_usage', None):
            for user in ('user-a', 'user-b'):
                home = Path(tmp) / user
                image = home / 'generated_images' / thread / 'result.png'
                image.parent.mkdir(parents=True)
                Image.new('RGB', (8, 8)).save(image)
                with patch.dict(os.environ, CODEX_HOME=str(home)), \
                        patch('subprocess.run', side_effect=[login, reply]) as calls:
                    result = archive._generate_candidate('作画', [], 'codex', 'my-model')
                    self.assertEqual(result, image)
                    login_call, exec_call = calls.call_args_list
                    self.assertEqual(login_call.args[0], ['codex', 'login', 'status'])
                    self.assertEqual(exec_call.args[0][:2], ['codex', 'exec'])
                    self.assertIn('my-model', exec_call.args[0])
                    self.assertEqual(exec_call.kwargs['env']['CODEX_HOME'], str(home))
