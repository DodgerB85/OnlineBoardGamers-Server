"""GPU evaluation server for selfplay --server (protocol in src/remote.rs).

Runs `workers` processes, listening on SOCKET.0, SOCKET.1, ...: one Python
thread cannot keep up with batching, so the client spreads games over them.
az.py starts it; alone, for tests:
    python train/serve.py SOCKET [WORKERS]
"""

import multiprocessing
import socket
import struct
import sys
import threading
import time
from pathlib import Path

import numpy as np
import torch

from az import SEATS
from bakeoff import CARD_F, CARDS, SEAT_F, import_tf


def read(conn, n):
    b = bytearray(n)
    view, got = memoryview(b), 0
    while got < n:
        k = conn.recv_into(view[got:], n - got)
        if not k:
            raise EOFError
        got += k
    return b


def handle(conn, device):
    models = []
    with conn, torch.no_grad(), torch.autocast("cuda", dtype=torch.bfloat16, enabled=device == "cuda"):
        while True:
            try:
                kind, n = struct.unpack("<2I", read(conn, 8))
            except EOFError:
                return
            if kind == 0:
                model = import_tf(read(conn, n).decode()).to(device).eval()
                models.append(model)
                conn.sendall(struct.pack("<I", len(models) - 1))
                continue
            head = np.frombuffer(read(conn, 12 * n), dtype="<u4").reshape(3, n)
            model_ids, nnz, nslots = head
            tot, ts = int(nnz.sum()), int(nslots.sum())
            body = read(conn, 8 * tot + 4 * ts)
            # Built on the GPU: on the CPU this took more time than the net.
            words = torch.frombuffer(body, dtype=torch.int32).to(device)
            idx, val, slots = words[:tot].long(), words[tot:2 * tot].view(torch.float32), words[2 * tot:].long()
            counts = torch.from_numpy(head.astype(np.int64)).to(device)
            rows = torch.repeat_interleave(torch.arange(n, device=device), counts[1], output_size=tot)
            obs = torch.zeros(n, models[0].g_size + CARDS * CARD_F + SEATS * SEAT_F, device=device)
            obs[rows, idx] = val
            plog = torch.empty(n, models[0].policy.out_features, device=device)
            vlog = torch.empty(n, SEATS + 1, device=device)
            ids = counts[0]
            for m in set(model_ids.tolist()):
                pick = (ids == m).nonzero().flatten()
                p, v = models[m](obs[pick])
                plog[pick], vlog[pick] = p.float(), v.float()
            srows = torch.repeat_interleave(torch.arange(n, device=device), counts[2], output_size=ts)
            logits = plog[srows, slots]
            conn.sendall(logits.float().cpu().numpy().astype("<f4").tobytes()
                         + vlog.float().cpu().numpy().astype("<f4").tobytes())


def listen(path, device):
    torch.set_num_threads(1)
    Path(path).unlink(missing_ok=True)
    srv = socket.socket(socket.AF_UNIX)
    srv.bind(str(path))
    srv.listen()
    while True:
        conn, _ = srv.accept()
        threading.Thread(target=handle, args=(conn, device), daemon=True).start()


def start(path, device, workers=4):
    """Worker processes, started fresh (not forked: the caller may hold CUDA state); they end with the caller."""
    ctx = multiprocessing.get_context("spawn")
    procs = [ctx.Process(target=listen, args=(f"{path}.{i}", device), daemon=True) for i in range(workers)]
    for p in procs:
        p.start()
    for i in range(workers):  # ready once every socket exists
        while not Path(f"{path}.{i}").exists():
            time.sleep(0.1)
    return procs


if __name__ == "__main__":
    start(sys.argv[1], "cuda" if torch.cuda.is_available() else "cpu", int(sys.argv[2]) if len(sys.argv) > 2 else 4)
    threading.Event().wait()
