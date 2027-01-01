#!/usr/bin/env python3
"""Cockpit's copies for the phone, on a server of your own (docs/phone.md).

Cockpit runs this over SSH, with a key that may run nothing else. It keeps the boards put on the phone in www/, the
folder `tailscale serve` shows to your own devices. The boards are scrambled before they leave the computer and opened
by the phone: nobody on this server can read them, this script included. Nothing here reaches the computer.

It is asked in lines of JSON; a line with a size is followed by that many bytes. It answers in lines of JSON.
  hello                             what runs here, and the address the folder is served at
  have    device, names             which of these pieces aren't here yet, and which page files are
  put     name, size                one piece
  app     path, size                one file of the phone's page
  commit  device, kid, list, names  what this computer has on the phone from now on; what nobody needs any more goes
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

VERSION = 1
ROOT = os.path.realpath(sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__)))
WWW = os.path.join(ROOT, 'www')
PIECES = os.path.join(WWW, 'b')
STATE = os.path.join(ROOT, 'state')
BOARDS = os.path.join(WWW, 'boards.json')
APP = os.path.join(ROOT, 'app.json')

NAME = re.compile(r'[0-9a-f]{40}')
DEVICE = re.compile(r'[a-z0-9]{8,24}')
KID = re.compile(r'[0-9a-f]{12}')
# a file of the page: index.html, icons/180.png, assets/mermaid-x1.js (no folder or file that starts with a dot)
PAGE_FILE = re.compile(r'(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,60}/){0,2}[A-Za-z0-9_-][A-Za-z0-9._-]{0,120}')

MAX_LINE = 4 * 1024 * 1024
MAX_PIECE = 40 * 1024 * 1024
MAX_NAMES = 40000
LEAVE_FREE = 1024 * 1024 * 1024
DAY = 24 * 3600


def say(answer):
    sys.stdout.write(json.dumps(answer) + '\n')
    sys.stdout.flush()


def refuse(why):
    say({'error': why})
    sys.exit(1)


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def read_json(file, otherwise):
    try:
        with open(file, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return otherwise


def write_json(file, value):
    write(file, json.dumps(value).encode('utf-8'))


def write(file, data):
    """Whole or not at all: a page being loaded never sees half a file."""
    os.makedirs(os.path.dirname(file), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=ROOT, prefix='.new-')
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
        os.chmod(tmp, 0o644)
        os.replace(tmp, file)
    except BaseException:
        os.unlink(tmp)
        raise


def take(size):
    """The bytes that follow a line."""
    if not isinstance(size, int) or isinstance(size, bool) or not 0 <= size <= MAX_PIECE:
        refuse('That piece is too big')
    if shutil.disk_usage(ROOT).free - size < LEAVE_FREE:
        refuse('The server has less than 1 GB of room left')
    data = sys.stdin.buffer.read(size)
    if len(data) != size:
        sys.exit(1)  # the connection dropped: nobody is there to be told
    return data


def address():
    """Where `tailscale serve` shows the folder, or '' while it doesn't."""
    if os.environ.get('COCKPIT_PHONE_ADDRESS'):  # (trying it out with no Tailscale)
        return os.environ['COCKPIT_PHONE_ADDRESS']
    try:
        got = subprocess.run(['tailscale', 'serve', 'status', '--json'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=8)
        for host, site in (json.loads(got.stdout or b'{}').get('Web') or {}).items():
            for mount, shows in (site.get('Handlers') or {}).items():
                if shows.get('Path') and os.path.realpath(shows['Path']) == WWW:
                    return 'https://' + re.sub(r':443$', '', host) + mount.rstrip('/') + '/'
    except (OSError, ValueError, AttributeError, subprocess.SubprocessError):
        pass
    return ''


def hello(_ask):
    say({'ok': True, 'v': VERSION, 'folder': WWW, 'address': address()})


def is_device(ask):
    return matches(DEVICE, ask.get('device'))


def are_names(names):
    return isinstance(names, list) and len(names) <= MAX_NAMES and all(matches(NAME, n) for n in names)


def is_here(name):
    """(One with nothing in it was cut off by a power cut, or a full disk: as good as not here.)"""
    try:
        return os.stat(os.path.join(PIECES, name)).st_size > 0
    except OSError:
        return False


def have(ask):
    names = ask.get('names')
    if not is_device(ask) or not are_names(names):
        refuse('That list of pieces is not one')
    with Alone():
        # what this computer is about to have here, kept until it commits: another one's commit leaves these alone, and
        # its own next one takes off what came and was never put on a board (the connection dropped)
        file = coming(ask['device'])
        before = [n for n in read_json(file, {}).get('names') or [] if is_here(n)]
        write_json(file, {'names': sorted({*names, *before})})
        missing = [n for n in names if not is_here(n)]
        app = read_json(APP, {})
    say({'ok': True, 'v': VERSION, 'address': address(), 'missing': missing, 'app': app})


def put(ask):
    if not matches(NAME, ask.get('name')):
        refuse('That name is not a piece')
    write(os.path.join(PIECES, ask['name']), take(ask.get('size')))


def page_file(path):
    return matches(PAGE_FILE, path) and path != 'boards.json' and not path.startswith('b/')


def app(ask):
    if not page_file(ask.get('path')):
        refuse('That name is not a file of the page')
    write(os.path.join(WWW, *ask['path'].split('/')), take(ask.get('size')))


def coming(device):
    return os.path.join(STATE, device + '.coming')


def commit(ask):
    kid, names, listed = ask.get('kid'), ask.get('names'), ask.get('list')
    if not is_device(ask) or not matches(KID, kid) or not are_names(names):
        refuse('That is not a board')
    if listed and listed not in names:
        refuse('The list of boards is not among its pieces')
    with Alone():
        if not all(is_here(n) for n in names):
            refuse('Some pieces did not arrive')
        mine, came = os.path.join(STATE, ask['device'] + '.json'), coming(ask['device'])
        before = {n for file in (mine, came) for n in read_json(file, {}).get('names') or []}
        if listed:
            write_json(mine, {'kid': kid, 'list': listed, 'names': names, 'at': int(time.time() * 1000)})
        elif os.path.exists(mine):
            os.unlink(mine)
        if os.path.exists(came):
            os.unlink(came)
        if isinstance(ask.get('app'), dict):
            keep_app(ask['app'])
        devices, wanted = [], set()
        for file in sorted(os.listdir(STATE)):
            at = os.path.join(STATE, file)
            s = read_json(at, {})
            if file.endswith('.json') and s:
                devices.append((file[:-5], s))
                wanted.update(s['names'])
            elif file.endswith('.coming') and os.stat(at).st_mtime > time.time() - DAY:
                wanted.update(s.get('names') or [])
            elif file.endswith('.coming'):
                os.unlink(at)  # a computer that began a day ago and never came back
        write_json(BOARDS, {'v': 1, 'devices': [{'id': d, 'kid': s['kid'], 'at': s['at'], 'list': s['list']} for d, s in devices]})
        removed = clear(wanted, before)
    say({'ok': True, 'removed': removed})


def clear(wanted, mine):
    """Removes what no computer has on the phone: at once what this one had, after a day what never got that far."""
    removed = 0
    old = time.time() - DAY
    for entry in os.scandir(PIECES) if os.path.isdir(PIECES) else []:
        if entry.name not in wanted and (entry.name in mine or entry.stat().st_mtime < old):
            os.unlink(entry.path)
            removed += 1
    for entry in os.scandir(ROOT):
        if entry.name.startswith('.new-') and entry.stat().st_mtime < old:
            os.unlink(entry.path)
    return removed


def keep_app(made):
    """The page's files as they are now. One from before stays a week: a phone with the page still open may ask for it."""
    files = made.get('files')
    if not isinstance(files, dict) or not files or not all(page_file(p) for p in files):
        refuse('That is not a page')
    for path, sha in files.items():
        try:
            with open(os.path.join(WWW, *path.split('/')), 'rb') as f:
                if hashlib.sha1(f.read()).hexdigest() != sha:
                    refuse('A file of the page did not arrive whole')
        except OSError:
            refuse('A file of the page did not arrive')
    write_json(APP, {'version': str(made.get('version') or '')[:40], 'files': files})
    old = time.time() - 7 * DAY
    for folder, folders, names in os.walk(WWW):
        if folder == WWW and 'b' in folders:
            folders.remove('b')
        for name in names:
            file = os.path.join(folder, name)
            path = os.path.relpath(file, WWW).replace(os.sep, '/')
            if path not in files and path != 'boards.json' and os.stat(file).st_mtime < old:
                os.unlink(file)


class Alone:
    """One computer at a time settles what's here."""

    def __enter__(self):
        os.makedirs(STATE, exist_ok=True)
        self.file = open(os.path.join(ROOT, '.lock'), 'w')
        try:
            import fcntl
            fcntl.flock(self.file, fcntl.LOCK_EX)
        except ImportError:
            pass  # (Windows, where this is only tried out)

    def __exit__(self, *_):
        self.file.close()


ASKED = {'hello': hello, 'have': have, 'put': put, 'app': app, 'commit': commit}


def main():
    os.umask(0o022)
    os.makedirs(WWW, exist_ok=True)
    while True:
        line = sys.stdin.buffer.readline(MAX_LINE)
        if not line:
            return
        try:
            ask = json.loads(line)
            do = ASKED[ask['op']]
        except (ValueError, KeyError, TypeError):
            refuse('That is not something this script does')
        try:
            do(ask)
        except OSError as e:
            refuse('The server could not write it: %s' % (e.strerror or e))


main()
