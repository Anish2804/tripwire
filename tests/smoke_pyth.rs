//! PHASE 0 smoke test: LiteSVM loads FORGED PriceUpdateV2 accounts (test fixtures, clearly
//! labelled) owned by the Pyth receiver program, and an Anchor instruction deserialises them.
//! Also proves the owner check, Full-verification check, age check and window check fire.
use {
    anchor_lang::{prelude::Pubkey, AccountSerialize, InstructionData, ToAccountMetas},
    litesvm::LiteSVM,
    pyth_solana_receiver_sdk::price_update::{PriceFeedMessage, PriceUpdateV2, VerificationLevel},
    solana_account::Account,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    anchor_lang::solana_program::instruction::Instruction,
};

const NOW: i64 = 1_796_400_000;

fn forged(level: VerificationLevel, publish_time: i64, feed_id: [u8; 32]) -> Vec<u8> {
    let pu = PriceUpdateV2 {
        write_authority: Pubkey::new_unique(),
        verification_level: level,
        price_message: PriceFeedMessage {
            feed_id,
            price: 6_429_724_787, // $64.29724787 (expo -8)
            conf: 1_382_721,
            exponent: -8,
            publish_time,
            prev_publish_time: publish_time - 1,
            ema_price: 6_429_000_000,
            ema_conf: 1_000_000,
        },
        posted_slot: 1,
    };
    let mut buf = Vec::with_capacity(PriceUpdateV2::LEN);
    pu.try_serialize(&mut buf).unwrap();
    // Full = 1-byte enum, Partial = 2 bytes; real accounts are allocated at LEN (134), so a
    // Full update carries one trailing zero byte on chain (observed on devnet: len 134).
    assert!(buf.len() <= PriceUpdateV2::LEN);
    buf.resize(PriceUpdateV2::LEN, 0);
    buf
}

struct Env { svm: LiteSVM, payer: Keypair }

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!("../target/deploy/pyth_smoke.so");
    svm.add_program(pyth_smoke::id(), bytes).unwrap();
    let payer = Keypair::new();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    let mut clock: Clock = svm.get_sysvar();
    clock.unix_timestamp = NOW;
    svm.set_sysvar(&clock);
    Env { svm, payer }
}

fn put(env: &mut Env, owner: Pubkey, data: Vec<u8>) -> Pubkey {
    let k = Pubkey::new_unique();
    env.svm.set_account(k, Account { lamports: 10_000_000, data, owner, executable: false, rent_epoch: 0 }).unwrap();
    k
}

fn send(env: &mut Env, ix_data: Vec<u8>, price_update: Pubkey) -> Result<Vec<String>, Vec<String>> {
    let ix = Instruction::new_with_bytes(
        pyth_smoke::id(), &ix_data,
        pyth_smoke::accounts::ReadPrice { price_update }.to_account_metas(None),
    );
    env.svm.expire_blockhash();
    let msg = Message::new_with_blockhash(&[ix], Some(&env.payer.pubkey()), &env.svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&env.payer]).unwrap();
    match env.svm.send_transaction(tx) { Ok(m) => Ok(m.logs), Err(e) => Err(e.meta.logs) }
}

fn fresh(max_age: u64) -> Vec<u8> { pyth_smoke::instruction::FreshRead { max_age_secs: max_age }.data() }
fn window(a: i64, b: i64) -> Vec<u8> { pyth_smoke::instruction::WindowRead { after_ts: a, until_ts: b }.data() }
fn has(logs: &[String], s: &str) -> bool { logs.iter().any(|l| l.contains(s)) }
const RECEIVER: Pubkey = pyth_solana_receiver_sdk::ID;
const FEED: [u8; 32] = pyth_smoke::SOL_USD_FEED_ID;

#[test]
fn receiver_id_is_expected() {
    assert_eq!(RECEIVER.to_string(), "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
}

#[test]
fn fresh_full_update_is_read() {
    let mut env = setup();
    let k = put(&mut env, RECEIVER, forged(VerificationLevel::Full, NOW - 5, FEED));
    let logs = send(&mut env, fresh(10), k).expect("fresh read should pass");
    println!("{}", logs.join("\n"));
    assert!(has(&logs, "FRESH_OK price=6429724787"));
}

#[test]
fn wrong_owner_is_refused() {
    let mut env = setup();
    let k = put(&mut env, Pubkey::new_unique(), forged(VerificationLevel::Full, NOW - 5, FEED));
    let logs = send(&mut env, fresh(10), k).unwrap_err();
    println!("{}", logs.join("\n"));
    assert!(has(&logs, "AccountOwnedByWrongProgram"));
}

#[test]
fn stale_update_is_refused_by_age_check() {
    let mut env = setup();
    let k = put(&mut env, RECEIVER, forged(VerificationLevel::Full, NOW - 11, FEED));
    let logs = send(&mut env, fresh(10), k).unwrap_err();
    println!("{}", logs.join("\n"));
    assert!(has(&logs, "PriceTooOld"));
}

#[test]
fn partial_verification_is_refused_both_paths() {
    let mut env = setup();
    let k = put(&mut env, RECEIVER, forged(VerificationLevel::Partial { num_signatures: 5 }, NOW - 5, FEED));
    let l1 = send(&mut env, fresh(10), k).unwrap_err();
    assert!(has(&l1, "InsufficientVerificationLevel"), "{l1:?}");
    let l2 = send(&mut env, window(NOW - 100, NOW), k).unwrap_err();
    assert!(has(&l2, "NotFullyVerified"), "{l2:?}");
}

#[test]
fn wrong_feed_is_refused() {
    let mut env = setup();
    let k = put(&mut env, RECEIVER, forged(VerificationLevel::Full, NOW - 5, [7u8; 32]));
    let logs = send(&mut env, fresh(10), k).unwrap_err();
    assert!(has(&logs, "MismatchedFeedId"), "{logs:?}");
}

#[test]
fn historical_window_read_ignores_age_but_enforces_window() {
    let mut env = setup();
    // published 3000s ago: far older than any age limit, but inside the window -> accepted
    let k = put(&mut env, RECEIVER, forged(VerificationLevel::Full, NOW - 3000, FEED));
    let ok = send(&mut env, window(NOW - 3600, NOW - 1000), k).expect("in-window historical read");
    println!("{}", ok.join("\n"));
    assert!(has(&ok, "WINDOW_OK"));
    // publish_time == after_ts -> refused (strict >)
    let e1 = send(&mut env, window(NOW - 3000, NOW), k).unwrap_err();
    assert!(has(&e1, "ProofBeforeWindow"), "{e1:?}");
    // publish_time > until_ts -> refused
    let e2 = send(&mut env, window(NOW - 3600, NOW - 3001), k).unwrap_err();
    assert!(has(&e2, "ProofAfterWindow"), "{e2:?}");
    // publish_time == until_ts -> accepted (inclusive <=)
    send(&mut env, window(NOW - 3600, NOW - 3000), k).expect("inclusive upper bound");
}
