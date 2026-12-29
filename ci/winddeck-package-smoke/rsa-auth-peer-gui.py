"""Disposable localhost RSA-SHA2 test peer: generates its own key; never executes a command."""
import argparse
import base64
import hashlib
import json
import os
import pathlib
import socket
import subprocess
import tempfile
import threading
import time

import paramiko
from paramiko.auth_handler import AuthHandler

parser = argparse.ArgumentParser()
parser.add_argument('--state', required=True)
parser.add_argument('--allowed', choices=['rsa-sha2-256', 'rsa-sha2-512'], default='rsa-sha2-256')
parser.add_argument('--no-server-sig-algs', action='store_true')
parser.add_argument('--nonce', required=True)
parser.add_argument('--allow-synthetic-password', action='store_true')
parser.add_argument('--timeout-seconds', type=int, default=180)
args = parser.parse_args()
if not 1 <= args.timeout_seconds <= 300 or not 1 <= len(args.nonce) <= 128 or not args.nonce.isascii():
    parser.error('Invalid synthetic timeout or nonce')
state = pathlib.Path(args.state).resolve()
state.parent.mkdir(parents=True, exist_ok=True)
if state.exists():
    parser.error('Choose a new fixture state file')
host = paramiko.ECDSAKey.generate()
digest = base64.b64encode(hashlib.sha256(host.asbytes()).digest()).decode()
events = []
lock = threading.RLock()
port = 0
key_path = None
def record(event):
    with lock:
        events.append(event)
        report()
def report():
    with lock:
        tmp = state.with_suffix('.tmp')
        tmp.write_text(json.dumps({
            'port': port, 'keyType': host.get_name(), 'digest': digest,
            'username': 'synthetic-rsa', 'privateKeyPath': str(key_path),
            'allowed': args.allowed, 'advertiseServerSigAlgs': not args.no_server_sig_algs,
            'events': events,
        }))
        for attempt in range(50):
            try:
                os.replace(tmp, state)
                break
            except PermissionError:
                if attempt == 49:
                    raise
                time.sleep(.02)

# Record request algorithms while retaining actual Paramiko acceptance and signature verification.
original = AuthHandler._generate_key_from_request
def observe(self, algorithm, keyblob):
    record('publickey-algorithm:' + algorithm)
    return original(self, algorithm, keyblob)
AuthHandler._generate_key_from_request = observe

class Server(paramiko.ServerInterface):
    def get_allowed_auths(self, username):
        return 'publickey,password' if args.allow_synthetic_password else 'publickey'
    def check_auth_none(self, username):
        record('auth-none')
        return paramiko.AUTH_FAILED
    def check_auth_password(self, username, password):
        if args.allow_synthetic_password and username == 'synthetic-rsa' and password == os.environ.get('SMOKE_PASSWORD'):
            record('password-auth')
            return paramiko.AUTH_SUCCESSFUL
        record('password-rejected')
        return paramiko.AUTH_FAILED
    def check_auth_publickey(self, username, key):
        if username == 'synthetic-rsa' and key == good:
            record('matching-publickey')
            return paramiko.AUTH_SUCCESSFUL
        record('rejected-publickey')
        return paramiko.AUTH_FAILED
    def check_channel_request(self, kind, chanid):
        return paramiko.OPEN_SUCCEEDED if kind == 'session' else paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED
    def check_channel_pty_request(self, *args):
        return True
    def check_channel_shell_request(self, channel):
        record('authenticated-shell')
        threading.Thread(target=self.shell, args=(channel,), daemon=True).start()
        return True
    def shell(self, channel):
        try:
            channel.settimeout(.5)
            time.sleep(.1)
            channel.sendall(b'SYNTHETIC-RSA-READY\r\n')
            record('ready-sent')
            received = b''
            while not channel.closed:
                try:
                    chunk = channel.recv(1024)
                except socket.timeout:
                    continue
                if not chunk:
                    break
                received += chunk
                if args.nonce.encode() in received:
                    channel.sendall(('ECHO:' + args.nonce + '\r\n').encode())
                    record('nonce-echoed')
                    received = b''
                elif len(received) > 4096:
                    break
        finally:
            channel.close()

def worker(conn):
    disabled = [a for a in paramiko.Transport._preferred_pubkeys if a != args.allowed]
    t = paramiko.Transport(conn, disabled_algorithms={'pubkeys': disabled}, server_sig_algs=not args.no_server_sig_algs)
    try:
        assert tuple(t.preferred_pubkeys) == (args.allowed,)
        t.add_server_key(host)
        t.start_server(server=Server())
        channels = []
        while t.is_active():
            c = t.accept(.5)
            if c:
                channels.append(c)
    finally:
        t.close()

with tempfile.TemporaryDirectory(prefix='synthetic-rsa-', dir=state.parent) as d:
    key_path = pathlib.Path(d) / 'id_rsa'
    subprocess.run(['ssh-keygen', '-q', '-t', 'rsa', '-b', '2048', '-N', '', '-f', str(key_path)], check=True)
    good = paramiko.RSAKey.from_private_key_file(str(key_path))
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(4)
        listener.settimeout(.5)
        port = listener.getsockname()[1]
        report()
        deadline = time.monotonic() + args.timeout_seconds
        while time.monotonic() < deadline:
            try:
                conn, _ = listener.accept()
            except socket.timeout:
                continue
            record('connection')
            threading.Thread(target=worker, args=(conn,), daemon=True).start()
