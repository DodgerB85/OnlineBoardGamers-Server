#![allow(clippy::collapsible_if, clippy::needless_range_loop)]
mod action;
mod blackmail;
mod crown;
mod crown_policy;
mod data;
mod engine;
mod events;
mod firm_plans;
mod firms;
mod flow;
mod hiring;
mod ops;
#[cfg(any(test, feature = "python"))]
mod outlook;
mod parliament;
mod presidency;
#[cfg(feature = "python")]
mod python;
mod revenue;
#[cfg(test)]
mod review_tests;
#[cfg(test)]
mod solo_tests;
mod scoring;
mod setup;
mod state;

pub use action::*;
pub use state::*;
#[cfg(feature = "wasm")]
mod wasm;
