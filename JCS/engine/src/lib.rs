// TODO(stub): data tables and helpers for unbuilt phases (events, parliament, firms) are unused for now.
#![allow(dead_code, clippy::collapsible_if, clippy::needless_range_loop)]
mod action;
mod data;
mod engine;
mod flow;
mod hiring;
mod ops;
mod presidency;
mod revenue;
mod setup;
mod state;
mod stubs;

pub use action::*;
pub use state::*;
#[cfg(feature = "wasm")]
mod wasm;
