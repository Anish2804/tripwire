//! LiteSVM harness for Tripwire. Loads the REAL compiled program (target/deploy/tripwire.so).
//! Test fixtures (clearly not real data): a test USDC mint we control, and forged
//! PriceUpdateV2 accounts owned by the Pyth receiver program (Phase 2 uses them).
use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, AccountSerialize, InstructionData, ToAccountMetas,
    },
    anchor_spl::token::spl_token,
    litesvm::{types::TransactionMetadata, LiteSVM},
    pyth_solana_receiver_sdk::price_update::{PriceFeedMessage, PriceUpdateV2, VerificationLevel},
    solana_account::Account,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    tripwire::state::*,
};

pub use solana_keypair::Keypair as Kp;
pub use solana_signer::Signer as _;

pub const START_TS: i64 = 1_796_400_000;
pub const USDC: u64 = 1_000_000;
/// SOL/USD feed id ef0d8b6f…80b56d (verified against Hermes in Phase 0).
pub const SOL_USD_FEED: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39,
    0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];
const BPF_LOADER_UPGRADEABLE: Pubkey = anchor_lang::solana_program::bpf_loader_upgradeable::ID;

pub type TxResult = Result<TransactionMetadata, Vec<String>>;

pub struct Harness {
    pub svm: LiteSVM,
    pub admin: Keypair,
    pub keeper: Keypair,
    pub mint_authority: Keypair,
    pub usdc_mint: Pubkey,
    /// Every token account the harness created, for the conservation invariant (I4).
    pub tracked_token_accounts: Vec<Pubkey>,
    /// Every Position bought through `buy` (for I2/I3).
    pub positions: Vec<Pubkey>,
    /// Ledger of admin flows through the helpers: vault balance must equal
    /// funded - withdrawn + sum(premium) - sum(payout of Claimed)  (catches any double payment, I3).
    pub funded: u64,
    pub withdrawn: u64,
    /// Fees moved out by withdraw_fees (the fee account must equal sum(fee_paid) - this).
    pub fees_withdrawn: u64,
    /// Successful claim count per position, as observed by the harness (I3).
    pub claims: std::collections::HashMap<Pubkey, u32>,
    /// Off for tests that move vault funds with raw instructions.
    pub strict_ledger: bool,
    /// I5 (L1): Autopilot agents and the USDC balance each agent token account must keep.
    pub agents: Vec<Pubkey>,
    pub agent_tokens: Vec<(Pubkey, u64)>,
}

pub fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &tripwire::ID).0
}
pub fn vault_pda() -> Pubkey {
    pda(&[VAULT_SEED])
}
pub fn vault_token_pda() -> Pubkey {
    pda(&[VAULT_TOKEN_SEED])
}
pub fn fee_token_pda() -> Pubkey {
    pda(&[FEE_TOKEN_SEED])
}
pub fn market_pda(symbol: &str) -> Pubkey {
    pda(&[MARKET_SEED, symbol.as_bytes()])
}
pub fn series_pda(market: &Pubkey, id: u64) -> Pubkey {
    pda(&[SERIES_SEED, market.as_ref(), &id.to_le_bytes()])
}
pub fn rule_pda(owner: &Pubkey) -> Pubkey {
    pda(&[RULE_SEED, owner.as_ref()])
}
pub fn authority_pda() -> Pubkey {
    pda(&[AUTHORITY_SEED])
}
pub fn position_pda(series: &Pubkey, owner: &Pubkey, nonce: u64) -> Pubkey {
    pda(&[POSITION_SEED, series.as_ref(), owner.as_ref(), &nonce.to_le_bytes()])
}

/// Assert a failed transaction carries the named Anchor error.
#[track_caller]
pub fn expect_err(res: TxResult, name: &str) -> Vec<String> {
    match res {
        Ok(_) => panic!("expected error {name}, transaction succeeded"),
        Err(logs) => {
            assert!(
                logs.iter().any(|l| l.contains(&format!("Error Code: {name}."))),
                "expected {name}, logs:\n{}",
                logs.join("\n")
            );
            logs
        }
    }
}

impl Default for Harness {
    fn default() -> Self {
        Self::new()
    }
}

impl Harness {
    pub fn new() -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program(tripwire::ID, include_bytes!("../target/deploy/tripwire.so")).unwrap();
        let admin = Keypair::new();
        let keeper = Keypair::new();
        let mint_authority = Keypair::new();
        for k in [&admin, &keeper, &mint_authority] {
            svm.airdrop(&k.pubkey(), 100_000_000_000).unwrap();
        }
        let mut h = Harness {
            svm, admin, keeper, mint_authority, usdc_mint: Pubkey::default(), tracked_token_accounts: vec![],
            positions: vec![], funded: 0, withdrawn: 0, fees_withdrawn: 0, claims: Default::default(), strict_ledger: true,
            agents: vec![], agent_tokens: vec![],
        };
        // On devnet the deployer is the upgrade authority; LiteSVM leaves it None, so set it.
        let admin_pk = h.admin.pubkey();
        h.set_upgrade_authority(Some(admin_pk));
        h.set_time(START_TS);
        h.usdc_mint = h.create_mint(6);
        h
    }

    pub fn set_upgrade_authority(&mut self, auth: Option<Pubkey>) {
        let pd = Pubkey::find_program_address(&[tripwire::ID.as_ref()], &BPF_LOADER_UPGRADEABLE).0;
        let mut acc = self.svm.get_account(&pd).expect("programdata");
        // bincode UpgradeableLoaderState::ProgramData { slot: u64, upgrade_authority_address: Option<Pubkey> }
        assert_eq!(&acc.data[0..4], &3u32.to_le_bytes());
        match auth {
            Some(k) => {
                acc.data[12] = 1;
                acc.data[13..45].copy_from_slice(k.as_ref());
            }
            None => {
                acc.data[12] = 0;
                acc.data[13..45].fill(0);
            }
        }
        self.svm.set_account(pd, acc).unwrap();
    }

    pub fn programdata(&self) -> Pubkey {
        Pubkey::find_program_address(&[tripwire::ID.as_ref()], &BPF_LOADER_UPGRADEABLE).0
    }

    pub fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }

    pub fn set_time(&mut self, ts: i64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp = ts;
        self.svm.set_sysvar(&c);
    }

    pub fn warp(&mut self, secs: i64) {
        let t = self.now() + secs;
        self.set_time(t);
    }

    pub fn send(&mut self, ixs: &[Instruction], payer: &Keypair, extra: &[&Keypair]) -> TxResult {
        self.svm.expire_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&payer.pubkey()), &self.svm.latest_blockhash());
        let mut signers: Vec<&Keypair> = vec![payer];
        signers.extend_from_slice(extra);
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &signers).unwrap();
        self.svm.send_transaction(tx).map_err(|e| e.meta.logs)
    }

    // ------------------------------------------------------------- SPL test fixtures

    pub fn create_mint(&mut self, decimals: u8) -> Pubkey {
        let mint = Keypair::new();
        let rent = self.svm.minimum_balance_for_rent_exemption(82);
        let ixs = [
            anchor_lang::solana_program::system_instruction::create_account(
                &self.mint_authority.pubkey(), &mint.pubkey(), rent, 82, &spl_token::ID,
            ),
            spl_token::instruction::initialize_mint2(&spl_token::ID, &mint.pubkey(), &self.mint_authority.pubkey(), None, decimals).unwrap(),
        ];
        let ma = self.mint_authority.insecure_clone();
        self.send(&ixs, &ma, &[&mint]).expect("create mint");
        mint.pubkey()
    }

    /// New token account for `owner` on `mint`, funded with `amount` by a real mint_to.
    pub fn token_account(&mut self, mint: &Pubkey, owner: &Pubkey, amount: u64) -> Pubkey {
        let acc = Keypair::new();
        let rent = self.svm.minimum_balance_for_rent_exemption(165);
        let ma = self.mint_authority.insecure_clone();
        let mut ixs = vec![
            anchor_lang::solana_program::system_instruction::create_account(&ma.pubkey(), &acc.pubkey(), rent, 165, &spl_token::ID),
            spl_token::instruction::initialize_account3(&spl_token::ID, &acc.pubkey(), mint, owner).unwrap(),
        ];
        if amount > 0 {
            ixs.push(spl_token::instruction::mint_to(&spl_token::ID, mint, &acc.pubkey(), &ma.pubkey(), &[], amount).unwrap());
        }
        self.send(&ixs, &ma, &[&acc]).expect("create token account");
        if *mint == self.usdc_mint {
            self.tracked_token_accounts.push(acc.pubkey());
        }
        acc.pubkey()
    }

    pub fn balance(&self, token_account: &Pubkey) -> u64 {
        let a = self.svm.get_account(token_account).expect("token account");
        u64::from_le_bytes(a.data[64..72].try_into().unwrap())
    }

    pub fn mint_supply(&self, mint: &Pubkey) -> u64 {
        let a = self.svm.get_account(mint).expect("mint");
        u64::from_le_bytes(a.data[36..44].try_into().unwrap())
    }

    // ------------------------------------------------------------- state readers

    pub fn fetch<T: AccountDeserialize>(&self, k: &Pubkey) -> T {
        let a = self.svm.get_account(k).expect("account exists");
        T::try_deserialize(&mut a.data.as_slice()).unwrap()
    }

    pub fn vault(&self) -> VaultState {
        self.fetch(&vault_pda())
    }

    /// I1: vault_token.amount >= locked_usdc.  I4: USDC conserved (sum of all tracked accounts,
    /// including vault and fee accounts, equals mint supply). Phase 2 adds I2/I3.
    pub fn assert_invariants(&self) {
        if self.svm.get_account(&vault_pda()).is_some() {
            let v = self.vault();
            assert!(self.balance(&vault_token_pda()) >= v.locked_usdc, "I1 violated");
        }
        let mut total: u64 = self.tracked_token_accounts.iter().map(|k| self.balance(k)).sum();
        for k in [vault_token_pda(), fee_token_pda()] {
            if self.svm.get_account(&k).is_some() {
                total += self.balance(&k);
            }
        }
        assert_eq!(total, self.mint_supply(&self.usdc_mint), "I4 violated: USDC not conserved");
        for (k, start) in &self.agent_tokens {
            assert_eq!(self.balance(k), *start, "I5 violated: agent USDC changed");
        }
        for k in &self.positions {
            let p: Position = self.fetch(k);
            assert!(!self.agents.contains(&p.owner), "I5 violated: a Position is owned by the agent");
        }

        if self.svm.get_account(&vault_pda()).is_none() {
            return;
        }
        let v = self.vault();
        let (mut locked, mut active, mut premiums, mut fees, mut paid) = (0u64, 0u64, 0u64, 0u64, 0u64);
        for k in &self.positions {
            let p: Position = self.fetch(k);
            premiums += p.premium_paid;
            fees += p.fee_paid;
            match p.status {
                PositionStatus::Active => {
                    locked += p.payout;
                    active += 1;
                }
                PositionStatus::Triggered => locked += p.payout,
                PositionStatus::Claimed => paid += p.payout,
                PositionStatus::Expired => {}
            }
            assert!(self.claims.get(k).copied().unwrap_or(0) <= 1, "I3 violated: {k} claimed twice");
            if p.status == PositionStatus::Claimed {
                assert_eq!(self.claims.get(k).copied(), Some(1), "I3: claimed status without exactly one claim");
            }
        }
        assert_eq!(v.locked_usdc, locked, "I2 violated: locked != sum(payout of Active+Triggered)");
        assert_eq!(v.active_count, active, "active_count mismatch");
        assert_eq!(self.balance(&fee_token_pda()), fees - self.fees_withdrawn, "fee account != sum(fee_paid) - fees withdrawn");
        if self.strict_ledger {
            assert_eq!(
                self.balance(&vault_token_pda()) as i128,
                self.funded as i128 - self.withdrawn as i128 + premiums as i128 - paid as i128,
                "I3/I4 ledger: vault balance != funded - withdrawn + premiums - claimed payouts"
            );
        }
    }

    // ------------------------------------------------------------- instruction builders

    pub fn ix_init_vault(&self, admin: &Pubkey, mint: &Pubkey, keeper: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::InitVault { keeper: *keeper }.data(),
            tripwire::accounts::InitVault {
                admin: *admin,
                program: tripwire::ID,
                program_data: self.programdata(),
                usdc_mint: *mint,
                vault_state: vault_pda(),
                vault_token: vault_token_pda(),
                fee_token: fee_token_pda(),
                token_program: spl_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn ix_fund(&self, admin: &Pubkey, admin_token: &Pubkey, mint: &Pubkey, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::FundVault { amount }.data(),
            tripwire::accounts::FundVault {
                admin: *admin,
                vault_state: vault_pda(),
                usdc_mint: *mint,
                vault_token: vault_token_pda(),
                admin_token: *admin_token,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn ix_withdraw(&self, admin: &Pubkey, admin_token: &Pubkey, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::WithdrawFree { amount }.data(),
            tripwire::accounts::WithdrawFree {
                admin: *admin,
                vault_state: vault_pda(),
                usdc_mint: self.usdc_mint,
                vault_token: vault_token_pda(),
                admin_token: *admin_token,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn ix_upsert_market(&self, admin: &Pubkey, symbol: &str, feed: [u8; 32], sigma_bps: u32, max_conf_bps: u16) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::UpsertMarket { symbol: symbol.to_string(), pyth_feed_id: feed, sigma_bps, max_conf_bps }.data(),
            tripwire::accounts::UpsertMarket {
                admin: *admin,
                vault_state: vault_pda(),
                market: market_pda(symbol),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn ix_create_series(&self, authority: &Pubkey, market: &Pubkey, series: &Pubkey, series_id: u64, kind: Kind, strike: u64, expiry_ts: i64) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::CreateSeries { series_id, kind, strike, expiry_ts }.data(),
            tripwire::accounts::CreateSeries {
                authority: *authority,
                vault_state: vault_pda(),
                market: *market,
                series: *series,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn ix_withdraw_fees(&self, admin: &Pubkey, admin_token: &Pubkey, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::WithdrawFees { amount }.data(),
            tripwire::accounts::WithdrawFees {
                admin: *admin,
                vault_state: vault_pda(),
                usdc_mint: self.usdc_mint,
                fee_token: fee_token_pda(),
                admin_token: *admin_token,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn ix_set_keeper(&self, admin: &Pubkey, keeper: Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::SetKeeper { keeper }.data(),
            tripwire::accounts::AdminOnly { admin: *admin, vault_state: vault_pda() }.to_account_metas(None),
        )
    }

    pub fn ix_set_paused(&self, admin: &Pubkey, paused: bool) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::SetPaused { paused }.data(),
            tripwire::accounts::AdminOnly { admin: *admin, vault_state: vault_pda() }.to_account_metas(None),
        )
    }

    // ------------------------------------------------------------- composite setup

    /// init_vault + fund `fund` USDC + SOL/USD market (sigma 8000, conf 100). Returns admin's token account.
    pub fn setup_vault(&mut self, fund: u64) -> Pubkey {
        let admin = self.admin.insecure_clone();
        let admin_token = self.token_account(&self.usdc_mint.clone(), &admin.pubkey(), fund);
        let ix = self.ix_init_vault(&admin.pubkey(), &self.usdc_mint, &self.keeper.pubkey());
        self.send(&[ix], &admin, &[]).expect("init_vault");
        if fund > 0 {
            self.fund(&admin_token, fund).expect("fund_vault");
        }
        let ix = self.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 8_000, 100);
        self.send(&[ix], &admin, &[]).expect("upsert_market");
        admin_token
    }

    // ------------------------------------------------------------- ledgered helpers

    pub fn fund(&mut self, admin_token: &Pubkey, amount: u64) -> TxResult {
        let admin = self.admin.insecure_clone();
        let ix = self.ix_fund(&admin.pubkey(), admin_token, &self.usdc_mint, amount);
        let r = self.send(&[ix], &admin, &[]);
        if r.is_ok() {
            self.funded += amount;
        }
        r
    }

    pub fn withdraw(&mut self, admin_token: &Pubkey, amount: u64) -> TxResult {
        let admin = self.admin.insecure_clone();
        let ix = self.ix_withdraw(&admin.pubkey(), admin_token, amount);
        let r = self.send(&[ix], &admin, &[]);
        if r.is_ok() {
            self.withdrawn += amount;
        }
        r
    }

    /// New funded user: (keypair, test-USDC token account).
    pub fn user(&mut self, usdc: u64) -> (Keypair, Pubkey) {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        let t = self.token_account(&self.usdc_mint.clone(), &k.pubkey(), usdc);
        (k, t)
    }

    /// Keeper creates the next series on SOL/USD. Returns the series PDA.
    pub fn series(&mut self, kind: Kind, strike: u64, expiry_ts: i64) -> Pubkey {
        let m = market_pda("SOL/USD");
        let id = self.fetch::<Market>(&m).series_count;
        let s = series_pda(&m, id);
        let keeper = self.keeper.insecure_clone();
        let ix = self.ix_create_series(&keeper.pubkey(), &m, &s, id, kind, strike, expiry_ts);
        self.send(&[ix], &keeper, &[]).expect("create_series");
        s
    }

    /// FORGED test fixture: Full-verified SOL/USD update owned by the receiver, price in 1e6 USD,
    /// expo -8, confidence 0.05%, published at `publish_time`.
    pub fn sol_price(&mut self, usd_1e6: u64, publish_time: i64) -> Pubkey {
        let price = (usd_1e6 as i64) * 100;
        self.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Full, SOL_USD_FEED, price, (price as u64) / 2_000, -8, publish_time)
    }

    /// Copy a forged price account to the SOL/USD push-feed address (what the Pyth pusher does on devnet), since
    /// buy_shield and auto_buy accept only that account (D110). Returns the push-feed address.
    pub fn pin(&mut self, price_update: &Pubkey) -> Pubkey {
        let push = tripwire::state::SOL_USD_PUSH_FEED;
        if *price_update != push {
            let acc = self.svm.get_account(price_update).unwrap();
            self.svm.set_account(push, acc).unwrap();
        }
        push
    }

    #[allow(clippy::too_many_arguments)]
    pub fn ix_buy(&self, buyer: &Pubkey, buyer_token: &Pubkey, market: &Pubkey, series: &Pubkey, price_update: &Pubkey, mint: &Pubkey, payout: u64, max_cost: u64, nonce: u64) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::BuyShield { payout, max_cost, nonce }.data(),
            tripwire::accounts::BuyShield {
                buyer: *buyer,
                vault_state: vault_pda(),
                market: *market,
                series: *series,
                price_update: *price_update,
                usdc_mint: *mint,
                buyer_token: *buyer_token,
                vault_token: vault_token_pda(),
                fee_token: fee_token_pda(),
                position: position_pda(series, buyer, nonce),
                token_program: spl_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    // ------------------------------------------------------------- L1 Autopilot

    /// A new Autopilot agent wallet with its own USDC account (tracked for I4 and I5).
    pub fn agent(&mut self, usdc: u64) -> (Keypair, Pubkey) {
        let (k, t) = self.user(usdc);
        self.agents.push(k.pubkey());
        self.agent_tokens.push((t, usdc));
        (k, t)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn ix_rule(&self, owner: &Pubkey, agent: &Pubkey, perp_is_long: bool, liq_price: u64, trigger_distance_bps: u16, min_horizon_secs: u32, payout: u64, max_total_cost: u64, expiry_ts: i64) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::CreateOrUpdateRule { agent: *agent, perp_is_long, liq_price, trigger_distance_bps, min_horizon_secs, payout, max_total_cost, expiry_ts }.data(),
            tripwire::accounts::CreateOrUpdateRule { owner: *owner, market: market_pda("SOL/USD"), rule: rule_pda(owner), system_program: system_program::ID }.to_account_metas(None),
        )
    }

    pub fn ix_revoke_rule(&self, owner: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::RevokeRule {}.data(),
            tripwire::accounts::RevokeRule { owner: *owner, rule: rule_pda(owner) }.to_account_metas(None),
        )
    }

    /// SPL ApproveChecked of `amount` to the Authority PDA (what the frontend bundles with the rule).
    pub fn ix_approve(&self, owner: &Pubkey, owner_token: &Pubkey, amount: u64) -> Instruction {
        spl_token::instruction::approve_checked(&spl_token::ID, owner_token, &self.usdc_mint, &authority_pda(), owner, &[], amount, 6).unwrap()
    }

    pub fn ix_spl_revoke(&self, owner: &Pubkey, owner_token: &Pubkey) -> Instruction {
        spl_token::instruction::revoke(&spl_token::ID, owner_token, owner, &[]).unwrap()
    }

    /// Arm: create_or_update_rule + ApproveChecked(max_total_cost) in ONE transaction.
    #[allow(clippy::too_many_arguments)]
    pub fn arm(&mut self, owner: &Keypair, owner_token: &Pubkey, agent: &Pubkey, perp_is_long: bool, liq_price: u64, payout: u64, max_total_cost: u64, expiry_ts: i64) -> TxResult {
        let ixs = [
            self.ix_rule(&owner.pubkey(), agent, perp_is_long, liq_price, DEFAULT_TRIGGER_DISTANCE_BPS, DEFAULT_MIN_HORIZON_SECS, payout, max_total_cost, expiry_ts),
            self.ix_approve(&owner.pubkey(), owner_token, max_total_cost),
        ];
        self.send(&ixs, owner, &[])
    }

    /// Revoke: revoke_rule + SPL Revoke in ONE transaction.
    pub fn disarm(&mut self, owner: &Keypair, owner_token: &Pubkey) -> TxResult {
        let ixs = [self.ix_revoke_rule(&owner.pubkey()), self.ix_spl_revoke(&owner.pubkey(), owner_token)];
        self.send(&ixs, owner, &[])
    }

    #[allow(clippy::too_many_arguments)]
    pub fn ix_auto_buy(&self, agent: &Pubkey, rule_owner: &Pubkey, owner_token: &Pubkey, series: &Pubkey, price_update: &Pubkey, nonce: u64) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::AutoBuy { nonce }.data(),
            tripwire::accounts::AutoBuy {
                agent: *agent,
                vault_state: vault_pda(),
                rule: rule_pda(rule_owner),
                market: market_pda("SOL/USD"),
                series: *series,
                price_update: *price_update,
                usdc_mint: self.usdc_mint,
                owner_token: *owner_token,
                authority: authority_pda(),
                vault_token: vault_token_pda(),
                fee_token: fee_token_pda(),
                position: position_pda(series, rule_owner, nonce),
                token_program: spl_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    /// auto_buy signed by `agent`; records the position on success.
    pub fn auto_buy(&mut self, agent: &Keypair, rule_owner: &Pubkey, owner_token: &Pubkey, series: &Pubkey, price_update: &Pubkey, nonce: u64) -> TxResult {
        let price_update = &self.pin(price_update);
        let ix = self.ix_auto_buy(&agent.pubkey(), rule_owner, owner_token, series, price_update, nonce);
        let r = self.send(&[ix], agent, &[]);
        if r.is_ok() {
            self.positions.push(position_pda(series, rule_owner, nonce));
        }
        r
    }

    pub fn rule(&self, owner: &Pubkey) -> Rule {
        self.fetch(&rule_pda(owner))
    }

    pub fn token(&self, k: &Pubkey) -> spl_token::state::Account {
        use anchor_lang::solana_program::program_pack::Pack;
        spl_token::state::Account::unpack(&self.svm.get_account(k).unwrap().data).unwrap()
    }

    /// buy_shield on SOL/USD with a generous max_cost; records the position on success.
    #[allow(clippy::too_many_arguments)]
    pub fn buy(&mut self, buyer: &Keypair, buyer_token: &Pubkey, series: &Pubkey, price_update: &Pubkey, payout: u64, max_cost: u64, nonce: u64) -> TxResult {
        let price_update = &self.pin(price_update);
        let ix = self.ix_buy(&buyer.pubkey(), buyer_token, &market_pda("SOL/USD"), series, price_update, &self.usdc_mint, payout, max_cost, nonce);
        let r = self.send(&[ix], buyer, &[]);
        if r.is_ok() {
            self.positions.push(position_pda(series, &buyer.pubkey(), nonce));
        }
        r
    }

    pub fn ix_trigger(&self, market: &Pubkey, series: &Pubkey, position: &Pubkey, price_update: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::TriggerPosition {}.data(),
            tripwire::accounts::TriggerPosition {
                vault_state: vault_pda(),
                market: *market,
                series: *series,
                position: *position,
                price_update: *price_update,
            }
            .to_account_metas(None),
        )
    }

    /// Permissionless trigger, sent by a fresh third-party wallet.
    pub fn trigger(&mut self, series: &Pubkey, position: &Pubkey, price_update: &Pubkey) -> TxResult {
        let anyone = Keypair::new();
        self.svm.airdrop(&anyone.pubkey(), 1_000_000_000).unwrap();
        let ix = self.ix_trigger(&market_pda("SOL/USD"), series, position, price_update);
        self.send(&[ix], &anyone, &[])
    }

    pub fn ix_claim(&self, owner: &Pubkey, position: &Pubkey, owner_token: &Pubkey, mint: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::ClaimPayout {}.data(),
            tripwire::accounts::ClaimPayout {
                owner: *owner,
                vault_state: vault_pda(),
                position: *position,
                usdc_mint: *mint,
                vault_token: vault_token_pda(),
                owner_token: *owner_token,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn claim(&mut self, owner: &Keypair, position: &Pubkey, owner_token: &Pubkey) -> TxResult {
        let ix = self.ix_claim(&owner.pubkey(), position, owner_token, &self.usdc_mint);
        let r = self.send(&[ix], owner, &[]);
        if r.is_ok() {
            *self.claims.entry(*position).or_default() += 1;
        }
        r
    }

    pub fn ix_expire(&self, series: &Pubkey, position: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            tripwire::ID,
            &tripwire::instruction::ExpirePosition {}.data(),
            tripwire::accounts::ExpirePosition { vault_state: vault_pda(), series: *series, position: *position }.to_account_metas(None),
        )
    }

    pub fn expire(&mut self, series: &Pubkey, position: &Pubkey) -> TxResult {
        let anyone = Keypair::new();
        self.svm.airdrop(&anyone.pubkey(), 1_000_000_000).unwrap();
        let ix = self.ix_expire(series, position);
        self.send(&[ix], &anyone, &[])
    }

    pub fn position(&self, k: &Pubkey) -> Position {
        self.fetch(k)
    }

    // ------------------------------------------------------------- forged oracle fixtures

    /// FORGED PriceUpdateV2 (test fixture) owned by `owner` (normally the Pyth receiver).
    #[allow(clippy::too_many_arguments)]
    pub fn forge_price(&mut self, owner: Pubkey, level: VerificationLevel, feed_id: [u8; 32], price: i64, conf: u64, expo: i32, publish_time: i64) -> Pubkey {
        let pu = PriceUpdateV2 {
            write_authority: Pubkey::new_unique(),
            verification_level: level,
            price_message: PriceFeedMessage {
                feed_id,
                price,
                conf,
                exponent: expo,
                publish_time,
                prev_publish_time: publish_time - 1,
                ema_price: price,
                ema_conf: conf,
            },
            posted_slot: 1,
        };
        let mut data = Vec::with_capacity(PriceUpdateV2::LEN);
        pu.try_serialize(&mut data).unwrap();
        data.resize(PriceUpdateV2::LEN, 0); // real accounts are allocated at LEN (Phase 0 finding)
        let k = Pubkey::new_unique();
        let lamports = self.svm.minimum_balance_for_rent_exemption(PriceUpdateV2::LEN);
        self.svm.set_account(k, Account { lamports, data, owner, executable: false, rent_epoch: 0 }).unwrap();
        k
    }
}
