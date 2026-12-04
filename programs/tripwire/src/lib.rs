//! Tripwire program. Phase 0: empty shell (no instructions yet).
use anchor_lang::prelude::*;

pub mod errors;
pub mod math;
pub mod oracle;
pub mod state;

declare_id!("TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif");

#[program]
pub mod tripwire {}
