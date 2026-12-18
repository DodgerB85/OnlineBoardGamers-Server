//! Client for `train/serve.py`, which evaluates transformer nets on the GPU.
//! Search threads block in `Remote::eval`; per server worker (sockets PATH.0,
//! PATH.1, ...), one connection thread sends every position waiting at that
//! moment as one batch, so the GPU sees large batches while many games run at
//! once (selfplay --threads in the hundreds). Each search thread sticks to one
//! worker.
//!
//! Over a Unix socket, little-endian u32 words unless noted:
//!   load:  0, path length, path bytes          -> model id
//!   batch: 1, count, model[count], nnz[count], nslots[count],
//!          index[sum nnz], f32 value[sum nnz], slot[sum nslots]
//!          -> f32 logits[sum nslots], f32 value logits[count][PLAYERS_MAX + 1]
//! Observations go sparse (index, value): most of the 8759 inputs are zero.

use crate::net::value_shares;
use crate::state::PLAYERS_MAX;
use std::io::{BufReader, BufWriter, Read, Write};
use std::os::unix::net::UnixStream;
use std::sync::mpsc::{Receiver, Sender, SyncSender, channel, sync_channel};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::{Mutex, OnceLock};

const V: usize = PLAYERS_MAX + 1;

struct Request {
    model: u32,
    obs: Vec<(u32, f32)>,
    slots: Vec<u32>,
    reply: SyncSender<(Vec<f32>, [f32; V])>,
}

struct Worker {
    /// Loads happen before the games start; the lock only guards them.
    stream: Mutex<UnixStream>,
    tx: Sender<Request>,
}

static WORKERS: OnceLock<Vec<Worker>> = OnceLock::new();

/// Route transformer weights loaded from now on to the server workers at `path`.N.
pub fn connect(path: &str) -> Result<(), String> {
    let mut workers = Vec::new();
    while let Ok(stream) = UnixStream::connect(format!("{path}.{}", workers.len())) {
        let (tx, rx) = channel();
        let io = stream.try_clone().map_err(|e| e.to_string())?;
        std::thread::spawn(move || serve_batches(io, rx));
        workers.push(Worker { stream: Mutex::new(stream), tx });
    }
    if workers.is_empty() {
        return Err(format!("{path}.0: no GPU server listening"));
    }
    WORKERS.set(workers).map_err(|_| "already connected".to_string())
}

/// A model loaded on every worker (same id on each: loads happen in the same order).
pub struct Remote {
    model: u32,
    tx: Vec<Sender<Request>>,
}

static NEXT_WORKER: AtomicUsize = AtomicUsize::new(0);
thread_local! {
    static WORKER: usize = NEXT_WORKER.fetch_add(1, Relaxed);
}

impl Remote {
    /// None when not connected: the caller evaluates on the CPU instead.
    pub fn load(path: &str) -> Result<Option<Remote>, String> {
        let Some(workers) = WORKERS.get() else { return Ok(None) };
        let path = std::fs::canonicalize(path).map_err(|e| format!("{path}: {e}"))?;
        let p = path.to_string_lossy();
        let mut msg = words(&[0, p.len() as u32]);
        msg.extend_from_slice(p.as_bytes());
        let mut ids = Vec::new();
        for w in workers {
            let mut s = w.stream.lock().unwrap();
            s.write_all(&msg).map_err(|e| e.to_string())?;
            let mut id = [0u8; 4];
            s.read_exact(&mut id).map_err(|e| format!("server refused {p}: {e}"))?;
            ids.push(u32::from_le_bytes(id));
        }
        if ids.iter().any(|&i| i != ids[0]) {
            return Err(format!("GPU server workers gave {p} different ids {ids:?}"));
        }
        Ok(Some(Remote { model: ids[0], tx: workers.iter().map(|w| w.tx.clone()).collect() }))
    }

    pub fn eval(&self, obs: &[f32], slots: &[usize], players: usize, logits: &mut Vec<f32>) -> [f32; PLAYERS_MAX] {
        let (reply, answer) = sync_channel(1);
        let obs = obs.iter().enumerate().filter(|(_, v)| **v != 0.0).map(|(i, &v)| (i as u32, v)).collect();
        let slots = slots.iter().map(|&a| a as u32).collect();
        let tx = &self.tx[WORKER.with(|w| *w) % self.tx.len()];
        tx.send(Request { model: self.model, obs, slots, reply }).expect("GPU server connection closed");
        let (l, v) = answer.recv().expect("GPU server connection closed");
        *logits = l;
        value_shares(|s| v[s], players)
    }
}

fn words(w: &[u32]) -> Vec<u8> {
    w.iter().flat_map(|x| x.to_le_bytes()).collect()
}

/// Two batches in flight: this thread sends the next batch while the
/// reply thread waits for the one the GPU is working on.
fn serve_batches(stream: UnixStream, rx: Receiver<Request>) {
    let (sent, replies) = sync_channel::<Vec<Request>>(1);
    let inp = stream.try_clone().expect("socket");
    std::thread::spawn(move || read_replies(inp, replies));
    let mut out = BufWriter::new(stream);
    while let Ok(first) = rx.recv() {
        let mut batch = vec![first];
        batch.extend(rx.try_iter());
        let mut msg = words(&[1, batch.len() as u32]);
        for col in [|r: &Request| r.model, |r: &Request| r.obs.len() as u32, |r: &Request| r.slots.len() as u32] {
            msg.extend(batch.iter().flat_map(|r| col(r).to_le_bytes()));
        }
        msg.extend(batch.iter().flat_map(|r| r.obs.iter().flat_map(|o| o.0.to_le_bytes())));
        msg.extend(batch.iter().flat_map(|r| r.obs.iter().flat_map(|o| o.1.to_le_bytes())));
        msg.extend(batch.iter().flat_map(|r| r.slots.iter().flat_map(|s| s.to_le_bytes())));
        out.write_all(&msg).and_then(|_| out.flush()).expect("GPU server connection closed");
        sent.send(batch).expect("reply thread ended");
    }
}

fn read_replies(stream: UnixStream, replies: Receiver<Vec<Request>>) {
    let mut inp = BufReader::new(stream);
    for batch in replies {
        let total: usize = batch.iter().map(|r| r.slots.len()).sum();
        let mut buf = vec![0u8; 4 * (total + V * batch.len())];
        inp.read_exact(&mut buf).expect("GPU server connection closed");
        let f: Vec<f32> = buf.as_chunks::<4>().0.iter().map(|&c| f32::from_le_bytes(c)).collect();
        let (mut at, values) = (0, &f[total..]);
        for (i, r) in batch.into_iter().enumerate() {
            let l = f[at..at + r.slots.len()].to_vec();
            at += r.slots.len();
            let _ = r.reply.send((l, values[i * V..][..V].try_into().unwrap()));
        }
    }
}
