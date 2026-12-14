"""実行中の処理を依頼単位で保持し、再読込後も同じ結果を受け取れるようにする。"""
from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
import select
import socket
from threading import Event, Lock, Thread
from time import monotonic
import traceback
from typing import Any, Callable, Iterator


class Stopped(Exception):
    pass


@dataclass
class Job:
    connection: socket.socket | None
    ready: Event = field(default_factory=Event)
    answer: dict[str, Any] = field(default_factory=dict)
    seen: float = field(default_factory=monotonic)
    stop: Event = field(default_factory=Event)
    message: str = '作画の準備中'

    def check(self) -> None:
        if self.stop.is_set():
            raise Stopped('この作画を停止しました。')
        if self.connection is None:
            if monotonic() - self.seen > 120:
                raise Stopped('画面との接続が2分間途切れたため、追加の制作を止めました。')
            return
        if select.select([self.connection], [], [], 0)[0] and not self.connection.recv(1, socket.MSG_PEEK):
            raise Stopped('執筆室への接続が切れたため、作画を停止しました。')


_jobs: dict[str, Job] = {}
_lock = Lock()
_current: ContextVar[Job | None] = ContextVar('art_job', default=None)


@contextmanager
def running(key: str, connection: socket.socket) -> Iterator[None]:
    job = Job(connection)
    with _lock:
        if not isinstance(key, str) or not key or key in _jobs:
            raise ValueError('作画依頼の識別子が不正です。')
        _jobs[key] = job
    token = _current.set(job)
    try:
        yield
    finally:
        _current.reset(token)
        with _lock:
            del _jobs[key]


def status(key: str, *, stop: bool = False) -> dict[str, str | bool]:
    with _lock:
        job = _jobs.get(key)
        if not job or job.ready.is_set():
            return dict(active=False, message='')
        if stop:
            job.stop.set()
        return dict(active=True, message='停止を受け付けました。処理中の応答を待っています。' if job.stop.is_set() else job.message)


def checkpoint(message: str = '') -> None:
    job = _current.get()
    if job:
        job.check()
        if message:
            job.message = message


def start(key: str, work: Callable[[], dict[str, Any]]) -> None:
    job = Job(None)
    with _lock:
        for old in [k for k, j in _jobs.items() if j.ready.is_set() and monotonic() - j.seen > 1800]:
            del _jobs[old]
        if not isinstance(key, str) or not key or key in _jobs:
            raise ValueError('制作依頼の識別子が重複しています。')
        _jobs[key] = job

    def execute() -> None:
        token = _current.set(job)
        try:
            job.check()
            job.answer = dict(result=work())
        except Stopped as error:
            job.answer = dict(stopped=True, message=str(error))
        except Exception as error:
            traceback.print_exc()
            job.answer = dict(error=str(error))
        finally:
            _current.reset(token)
            job.seen = monotonic()
            job.ready.set()

    Thread(target=execute, name='制作-' + key, daemon=True).start()


def wait(key: str, *, timeout: float = 1.5) -> dict[str, Any]:
    with _lock:
        job = _jobs.get(key)
        if not job or job.connection is not None:
            raise ValueError('制作依頼が見つかりません。自動で再実行はしていません。')
        job.seen = monotonic()
    if job.ready.wait(timeout):
        return dict(active=False, **job.answer)
    return dict(active=True, message=job.message)


def received(key: str) -> None:
    with _lock:
        if key in _jobs and _jobs[key].ready.is_set():
            del _jobs[key]
