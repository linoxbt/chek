#[test_only]
/// On-chain entries: requirements, deposits, the draw over the entry list and its payouts.
module chek::entry_tests;

use chek::campaign::{Self, Campaign, OrganizerCap};
use chek::config::{Self, Config};
use chek::enclave_app::{Self, CHEK, PcrAdmin};
use chek::merkle;
use enclave::enclave::EnclaveConfig;
use sui::clock::{Self, Clock};
use sui::coin::{Self, Coin};
use sui::random::{Self, Random};
use sui::sui::SUI;
use sui::test_scenario::{Self as ts, Scenario};

const SYSTEM: address = @0x0;
const ADMIN: address = @0xAD;
const ORG: address = @0xA11CE;
const OTHER: address = @0xB0B;

const T0: u64 = 1_764_000_000_000;
const DAY: u64 = 86_400_000;
const CLOSE: u64 = 1_764_086_400_000; // T0 + 1 day

const COIN: u8 = 0;
const OBJECTS: u8 = 1;
const DRAW: u8 = 0;
const JUDGED: u8 = 1;

const S_OPEN: u8 = 1;
const S_DRAWN: u8 = 3;
const S_SETTLED: u8 = 4;

const RULES_HASH: vector<u8> = x"67318f313ecd20e925ffbdb179e8094e40b51daeca1ff0cdf0cd584ab764a694";

public struct Pass has key, store { id: UID }

public struct OtherNft has key, store { id: UID }

public struct Prize has key, store { id: UID }

public struct USDX has drop {}

// === Harness ===

fun begin(): (Scenario, Clock) {
    let mut sc = ts::begin(SYSTEM);
    random::create_for_testing(sc.ctx());
    sc.next_tx(SYSTEM);
    {
        let mut r = sc.take_shared<Random>();
        r.update_randomness_state_for_testing(
            0,
            x"2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e",
            sc.ctx(),
        );
        ts::return_shared(r);
    };
    sc.next_tx(ADMIN);
    config::init_for_testing(sc.ctx());
    enclave_app::init_for_testing(sc.ctx());
    sc.next_tx(ADMIN);
    {
        let mut admin = sc.take_from_sender<PcrAdmin>();
        enclave_app::create_config(&mut admin, b"chek".to_string(), x"01", x"02", x"03", sc.ctx());
        sc.return_to_sender(admin);
    };
    let mut clock = clock::create_for_testing(sc.ctx());
    clock.set_for_testing(T0);
    (sc, clock)
}

fun finish(sc: Scenario, clock: Clock) {
    clock.destroy_for_testing();
    sc.end();
}

fun set_time(clock: &mut Clock, t: u64) {
    if (t > clock.timestamp_ms()) clock.set_for_testing(t);
}

fun user(i: u64): address {
    sui::address::from_u256(0x1000 + (i as u256))
}

/// A DRAFT on-chain campaign by ORG, not yet shared.
fun draft(sc: &mut Scenario, clock: &Clock, mode: u8, k: u16, prize_kind: u8): (Campaign<SUI>, OrganizerCap) {
    sc.next_tx(ORG);
    let cfg = sc.take_shared<Config>();
    let ec = sc.take_shared<EnclaveConfig<CHEK>>();
    let fee = coin::mint_for_testing<SUI>(cfg.fee_mist(), sc.ctx());
    let (mut c, cap) = campaign::create<SUI>(
        &cfg, &ec, fee, mode, k, CLOSE, b"walrus-rules-blob", RULES_HASH, prize_kind, clock, sc.ctx(),
    );
    ts::return_shared(cfg);
    ts::return_shared(ec);
    campaign::use_onchain_entries(&mut c, &cap);
    (c, cap)
}

fun fund(sc: &mut Scenario, c: &mut Campaign<SUI>, cap: &OrganizerCap, amount: u64) {
    campaign::fund_coin(c, cap, coin::mint_for_testing(amount, sc.ctx()));
}

/// Opens and shares; returns the campaign ID.
fun launch(clock: &Clock, mut c: Campaign<SUI>, cap: OrganizerCap): ID {
    campaign::open_entries(&mut c, &cap, clock);
    let id = object::id(&c);
    campaign::share(c);
    transfer::public_transfer(cap, ORG);
    id
}

fun take(sc: &Scenario, id: ID): Campaign<SUI> {
    sc.take_shared_by_id<Campaign<SUI>>(id)
}

fun zero(sc: &mut Scenario): Coin<SUI> { coin::zero<SUI>(sc.ctx()) }

/// `who` enters with no proofs, the given deposit and answer.
fun enter_plain(sc: &mut Scenario, clock: &Clock, id: ID, who: address, deposit: u64, answer: vector<u8>) {
    sc.next_tx(who);
    let mut c = take(sc, id);
    let t = campaign::begin_entry(&c, sc.ctx());
    let d = coin::mint_for_testing<SUI>(deposit, sc.ctx());
    campaign::enter(&mut c, t, d, answer, clock, sc.ctx());
    ts::return_shared(c);
}

fun draw_after_close(sc: &mut Scenario, clock: &mut Clock, id: ID) {
    set_time(clock, CLOSE + 1);
    sc.next_tx(OTHER);
    let r = sc.take_shared<Random>();
    let mut g = random::new_generator(&r, sc.ctx());
    let mut c = take(sc, id);
    campaign::draw_entries_for_testing(&mut c, &mut g, clock, sc.ctx());
    ts::return_shared(c);
    ts::return_shared(r);
}

fun status(sc: &mut Scenario, id: ID): u8 {
    sc.next_tx(OTHER);
    let c = take(sc, id);
    let s = campaign::status(&c);
    ts::return_shared(c);
    s
}

/// Total SUI held in coins by `who`.
fun sui_of(sc: &mut Scenario, who: address): u64 {
    sc.next_tx(who);
    let ids = ts::ids_for_sender<Coin<SUI>>(sc);
    let mut total = 0;
    let mut t = 0;
    while (t < ids.length()) {
        let c = sc.take_from_sender_by_id<Coin<SUI>>(ids[t]);
        total = total + c.value();
        sc.return_to_sender(c);
        t = t + 1;
    };
    total
}

// === Random Draw, no requirements ===

#[test]
fun onchain_draw_pays_winners_from_the_entry_list() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 3, COIN);
    fund(&mut sc, &mut c, &cap, 300);
    let id = launch(&clock, c, cap);
    assert!(status(&mut sc, id) == S_OPEN);

    let mut i = 0;
    while (i < 10) {
        enter_plain(&mut sc, &clock, id, user(i), 0, b"");
        i = i + 1;
    };
    sc.next_tx(OTHER);
    {
        let c = take(&sc, id);
        assert!(campaign::entry_count(&c) == 10);
        assert!(campaign::entry_at(&c, 4) == user(4));
        assert!(campaign::has_entered(&c, user(9)) && !campaign::has_entered(&c, OTHER));
        assert!(campaign::source(&c) == 1);
        ts::return_shared(c);
    };

    draw_after_close(&mut sc, &mut clock, id);
    assert!(status(&mut sc, id) == S_DRAWN);

    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    let winners = campaign::winners(&c);
    assert!(winners.length() == 3);
    let mut r = 0;
    while (r < 3) {
        campaign::distribute_entry_coin(&mut c, r as u16, sc.ctx());
        r = r + 1;
    };
    assert!(campaign::status(&c) == S_SETTLED);
    assert!(campaign::pool_value(&c) == 0);
    ts::return_shared(c);

    let mut r = 0;
    while (r < 3) {
        assert!(sui_of(&mut sc, user(winners[r] as u64)) == 100);
        r = r + 1;
    };
    finish(sc, clock);
}

#[test]
fun onchain_draw_with_fewer_entrants_than_winners_returns_remainder() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 5, COIN);
    fund(&mut sc, &mut c, &cap, 500);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    enter_plain(&mut sc, &clock, id, user(1), 0, b"");
    draw_after_close(&mut sc, &mut clock, id);

    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    assert!(campaign::winners(&c).length() == 2);
    campaign::distribute_entry_coin(&mut c, 0, sc.ctx());
    campaign::distribute_entry_coin(&mut c, 1, sc.ctx());
    // 500 / 2 divides evenly, so nothing is left over and the giveaway settles.
    assert!(campaign::status(&c) == S_SETTLED);
    assert!(campaign::pool_value(&c) == 0);
    ts::return_shared(c);
    assert!(sui_of(&mut sc, user(0)) == 250);
    assert!(sui_of(&mut sc, user(1)) == 250);
    finish(sc, clock);
}

#[test]
fun onchain_draw_with_no_entrants_refunds_the_organizer() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 2, COIN);
    fund(&mut sc, &mut c, &cap, 200);
    let id = launch(&clock, c, cap);
    let before = sui_of(&mut sc, ORG);
    draw_after_close(&mut sc, &mut clock, id);
    assert!(status(&mut sc, id) == S_SETTLED);
    assert!(sui_of(&mut sc, ORG) == before + 200);
    finish(sc, clock);
}

#[test]
fun onchain_object_draw_sends_each_winner_a_slot() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 2, OBJECTS);
    campaign::deposit_object(&mut c, &cap, Prize { id: object::new(sc.ctx()) });
    campaign::deposit_object(&mut c, &cap, Prize { id: object::new(sc.ctx()) });
    let id = launch(&clock, c, cap);
    let mut i = 0;
    while (i < 4) {
        enter_plain(&mut sc, &clock, id, user(i), 0, b"");
        i = i + 1;
    };
    draw_after_close(&mut sc, &mut clock, id);
    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    let winners = campaign::winners(&c);
    campaign::distribute_entry_object<SUI, Prize>(&mut c, 0);
    campaign::distribute_entry_object<SUI, Prize>(&mut c, 1);
    assert!(campaign::status(&c) == S_SETTLED);
    ts::return_shared(c);
    sc.next_tx(user(winners[0] as u64));
    assert!(ts::has_most_recent_for_sender<Prize>(&sc));
    finish(sc, clock);
}

#[test]
fun onchain_object_draw_with_no_entrants_refunds_objects() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, OBJECTS);
    campaign::deposit_object(&mut c, &cap, Prize { id: object::new(sc.ctx()) });
    let id = launch(&clock, c, cap);
    draw_after_close(&mut sc, &mut clock, id);
    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    campaign::refund_objects<SUI, Prize>(&mut c, 10);
    ts::return_shared(c);
    sc.next_tx(ORG);
    assert!(ts::has_most_recent_for_sender<Prize>(&sc));
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 14, location = chek::campaign)]
fun onchain_payout_twice_aborts() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 2, COIN);
    fund(&mut sc, &mut c, &cap, 200);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    enter_plain(&mut sc, &clock, id, user(1), 0, b"");
    enter_plain(&mut sc, &clock, id, user(2), 0, b"");
    draw_after_close(&mut sc, &mut clock, id);
    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    campaign::distribute_entry_coin(&mut c, 0, sc.ctx());
    campaign::distribute_entry_coin(&mut c, 0, sc.ctx());
    abort 0
}

#[test, expected_failure(abort_code = 12, location = chek::campaign)]
fun onchain_draw_before_close_aborts() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    sc.next_tx(OTHER);
    let r = sc.take_shared<Random>();
    let mut g = random::new_generator(&r, sc.ctx());
    let mut c = take(&sc, id);
    campaign::draw_entries_for_testing(&mut c, &mut g, &clock, sc.ctx());
    abort 0
}

#[test, expected_failure(abort_code = 4, location = chek::campaign)]
fun onchain_draw_cannot_be_expired_back_to_the_organizer() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    set_time(&mut clock, CLOSE + 3 * DAY);
    sc.next_tx(ORG);
    let mut c = take(&sc, id);
    campaign::expire(&mut c, &clock, sc.ctx());
    abort 0
}

#[test, expected_failure(abort_code = 4, location = chek::campaign)]
fun onchain_campaign_cannot_open_through_an_x_post() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::open(&mut c, &cap, 1, &clock);
    abort 0
}

#[test, expected_failure(abort_code = 7, location = chek::campaign)]
fun open_entries_needs_the_prize() {
    let (mut sc, clock) = begin();
    let (c, cap) = draft(&mut sc, &clock, DRAW, 2, COIN);
    launch(&clock, c, cap);
    abort 0
}

// === Entry rules ===

#[test, expected_failure(abort_code = 18, location = chek::campaign)]
fun entering_twice_aborts() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    abort 0
}

#[test, expected_failure(abort_code = 8, location = chek::campaign)]
fun entering_after_close_aborts() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    set_time(&mut clock, CLOSE + 1);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    abort 0
}

#[test, expected_failure(abort_code = 4, location = chek::campaign)]
fun entering_a_draft_aborts() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = object::id(&c);
    campaign::share(c);
    transfer::public_transfer(cap, ORG);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    abort 0
}

#[test, expected_failure(abort_code = 10, location = chek::campaign)]
fun a_ticket_cannot_be_used_by_someone_else() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    sc.next_tx(user(0));
    let mut c = take(&sc, id);
    let t = campaign::begin_entry(&c, sc.ctx());
    ts::return_shared(c);
    sc.next_tx(user(1));
    let mut c = take(&sc, id);
    let d = zero(&mut sc);
    campaign::enter(&mut c, t, d, b"", &clock, sc.ctx());
    abort 0
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun random_draw_rejects_an_answer() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"hello");
    abort 0
}

#[test]
fun judged_draw_stores_answers() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, JUDGED, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"Sui, because objects");
    sc.next_tx(OTHER);
    let c = take(&sc, id);
    assert!(campaign::answer(&c, 0) == b"Sui, because objects");
    ts::return_shared(c);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun judged_draw_needs_an_answer() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, JUDGED, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    abort 0
}

#[test, expected_failure(abort_code = 4, location = chek::campaign)]
fun judged_onchain_draw_cannot_use_draw_entries() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, JUDGED, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"x");
    draw_after_close(&mut sc, &mut clock, id);
    abort 0
}

#[test, expected_failure(abort_code = 4, location = chek::campaign)]
fun requirements_are_frozen_after_open() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::open_entries(&mut c, &cap, &clock);
    campaign::require_deposit(&mut c, &cap, 1000);
    abort 0
}

#[test, expected_failure(abort_code = 4, location = chek::campaign)]
fun requirements_need_onchain_source() {
    let (mut sc, clock) = begin();
    sc.next_tx(ORG);
    let cfg = sc.take_shared<Config>();
    let ec = sc.take_shared<EnclaveConfig<CHEK>>();
    let fee = coin::mint_for_testing<SUI>(cfg.fee_mist(), sc.ctx());
    let (mut c, cap) = campaign::create<SUI>(
        &cfg, &ec, fee, DRAW, 1, CLOSE, b"walrus-rules-blob", RULES_HASH, COIN, &clock, sc.ctx(),
    );
    campaign::require_deposit(&mut c, &cap, 1000);
    abort 0
}

// === Deposits ===

#[test]
fun deposits_are_refunded_to_every_entrant_in_batches() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::require_deposit(&mut c, &cap, 1_000);
    let id = launch(&clock, c, cap);
    let mut i = 0;
    while (i < 5) {
        enter_plain(&mut sc, &clock, id, user(i), 1_000, b"");
        i = i + 1;
    };
    sc.next_tx(OTHER);
    {
        let c = take(&sc, id);
        assert!(campaign::deposits_value(&c) == 5_000);
        ts::return_shared(c);
    };
    set_time(&mut clock, CLOSE + 1);
    sc.next_tx(OTHER);
    {
        let mut c = take(&sc, id);
        campaign::refund_deposits(&mut c, 2, &clock, sc.ctx());
        assert!(campaign::deposits_refunded(&c) == 2);
        campaign::refund_deposits(&mut c, 10, &clock, sc.ctx());
        assert!(campaign::deposits_refunded(&c) == 5);
        assert!(campaign::deposits_value(&c) == 0);
        ts::return_shared(c);
    };
    let mut i = 0;
    while (i < 5) {
        assert!(sui_of(&mut sc, user(i)) == 1_000);
        i = i + 1;
    };
    // The draw still works after refunds.
    draw_after_close(&mut sc, &mut clock, id);
    assert!(status(&mut sc, id) == S_DRAWN);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun wrong_deposit_aborts() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::require_deposit(&mut c, &cap, 1_000);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 999, b"");
    abort 0
}

#[test, expected_failure(abort_code = 12, location = chek::campaign)]
fun deposits_stay_locked_while_open() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::require_deposit(&mut c, &cap, 1_000);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 1_000, b"");
    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    campaign::refund_deposits(&mut c, 10, &clock, sc.ctx());
    abort 0
}

#[test, expected_failure(abort_code = 2, location = chek::campaign)]
fun deposit_over_cap_rejected() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    campaign::require_deposit(&mut c, &cap, 10_000_000_001);
    abort 0
}

// === Object (NFT / SuiNS) requirement ===

fun enter_with_pass(sc: &mut Scenario, clock: &Clock, id: ID, who: address) {
    sc.next_tx(who);
    let pass = sc.take_from_sender<Pass>();
    let mut c = take(sc, id);
    let mut t = campaign::begin_entry(&c, sc.ctx());
    campaign::prove_object<SUI, Pass>(&mut t, &mut c, &pass);
    let d = zero(sc);
    campaign::enter(&mut c, t, d, b"", clock, sc.ctx());
    ts::return_shared(c);
    sc.return_to_sender(pass);
}

fun pass_campaign(sc: &mut Scenario, clock: &Clock): ID {
    let (mut c, cap) = draft(sc, clock, DRAW, 1, COIN);
    fund(sc, &mut c, &cap, 100);
    campaign::require_object<SUI, Pass>(&mut c, &cap);
    launch(clock, c, cap)
}

#[test]
fun holder_of_the_required_object_can_enter() {
    let (mut sc, clock) = begin();
    let id = pass_campaign(&mut sc, &clock);
    sc.next_tx(ADMIN);
    transfer::public_transfer(Pass { id: object::new(sc.ctx()) }, user(0));
    enter_with_pass(&mut sc, &clock, id, user(0));
    sc.next_tx(OTHER);
    let c = take(&sc, id);
    assert!(campaign::entry_count(&c) == 1);
    ts::return_shared(c);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun entering_without_the_required_object_aborts() {
    let (mut sc, clock) = begin();
    let id = pass_campaign(&mut sc, &clock);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    abort 0
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun the_wrong_object_type_aborts() {
    let (mut sc, clock) = begin();
    let id = pass_campaign(&mut sc, &clock);
    sc.next_tx(ADMIN);
    transfer::public_transfer(OtherNft { id: object::new(sc.ctx()) }, user(0));
    sc.next_tx(user(0));
    let nft = sc.take_from_sender<OtherNft>();
    let mut c = take(&sc, id);
    let mut t = campaign::begin_entry(&c, sc.ctx());
    campaign::prove_object<SUI, OtherNft>(&mut t, &mut c, &nft);
    abort 0
}

#[test, expected_failure(abort_code = 18, location = chek::campaign)]
fun one_object_backs_only_one_entry() {
    let (mut sc, clock) = begin();
    let id = pass_campaign(&mut sc, &clock);
    sc.next_tx(ADMIN);
    transfer::public_transfer(Pass { id: object::new(sc.ctx()) }, user(0));
    enter_with_pass(&mut sc, &clock, id, user(0));
    // user(0) passes the same NFT to user(1), who tries to enter with it.
    sc.next_tx(user(0));
    let pass = sc.take_from_sender<Pass>();
    transfer::public_transfer(pass, user(1));
    enter_with_pass(&mut sc, &clock, id, user(1));
    abort 0
}

// === Coin requirement ===

#[test]
fun coin_holder_with_enough_can_enter() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::require_coin<SUI, USDX>(&mut c, &cap, 50);
    let id = launch(&clock, c, cap);
    sc.next_tx(user(0));
    let held = coin::mint_for_testing<USDX>(50, sc.ctx());
    let mut c = take(&sc, id);
    let mut t = campaign::begin_entry(&c, sc.ctx());
    campaign::prove_coin(&mut t, &c, &held);
    let d = zero(&mut sc);
    campaign::enter(&mut c, t, d, b"", &clock, sc.ctx());
    assert!(campaign::entry_count(&c) == 1);
    ts::return_shared(c);
    coin::burn_for_testing(held);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun coin_holder_below_minimum_aborts() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::require_coin<SUI, USDX>(&mut c, &cap, 50);
    let id = launch(&clock, c, cap);
    sc.next_tx(user(0));
    let held = coin::mint_for_testing<USDX>(49, sc.ctx());
    let c = take(&sc, id);
    let mut t = campaign::begin_entry(&c, sc.ctx());
    campaign::prove_coin(&mut t, &c, &held);
    abort 0
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun the_wrong_coin_aborts() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::require_coin<SUI, USDX>(&mut c, &cap, 50);
    let id = launch(&clock, c, cap);
    sc.next_tx(user(0));
    let held = coin::mint_for_testing<SUI>(1_000, sc.ctx());
    let c = take(&sc, id);
    let mut t = campaign::begin_entry(&c, sc.ctx());
    campaign::prove_coin(&mut t, &c, &held);
    abort 0
}

// === Allowlist ===

fun allowlist_root(): vector<u8> {
    merkle::node_hash(&merkle::leaf_hash(0, 0, user(0)), &merkle::leaf_hash(1, 0, user(1)))
}

fun allowlist_campaign(sc: &mut Scenario, clock: &Clock): ID {
    let (mut c, cap) = draft(sc, clock, DRAW, 1, COIN);
    fund(sc, &mut c, &cap, 100);
    campaign::require_allowlist(&mut c, &cap, allowlist_root());
    launch(clock, c, cap)
}

fun enter_allowlisted(sc: &mut Scenario, clock: &Clock, id: ID, who: address, index: u32, proof: vector<vector<u8>>) {
    sc.next_tx(who);
    let mut c = take(sc, id);
    let mut t = campaign::begin_entry(&c, sc.ctx());
    campaign::prove_allowlist(&mut t, &c, index, proof);
    let d = zero(sc);
    campaign::enter(&mut c, t, d, b"", clock, sc.ctx());
    ts::return_shared(c);
}

#[test]
fun allowlisted_addresses_can_enter() {
    let (mut sc, clock) = begin();
    let id = allowlist_campaign(&mut sc, &clock);
    enter_allowlisted(&mut sc, &clock, id, user(0), 0, vector[merkle::leaf_hash(1, 0, user(1))]);
    enter_allowlisted(&mut sc, &clock, id, user(1), 1, vector[merkle::leaf_hash(0, 0, user(0))]);
    sc.next_tx(OTHER);
    let c = take(&sc, id);
    assert!(campaign::entry_count(&c) == 2);
    ts::return_shared(c);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun someone_elses_allowlist_proof_aborts() {
    let (mut sc, clock) = begin();
    let id = allowlist_campaign(&mut sc, &clock);
    // user(2) replays user(0)'s leaf and proof.
    enter_allowlisted(&mut sc, &clock, id, user(2), 0, vector[merkle::leaf_hash(1, 0, user(1))]);
    abort 0
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun allowlist_campaign_without_proof_aborts() {
    let (mut sc, clock) = begin();
    let id = allowlist_campaign(&mut sc, &clock);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    abort 0
}

// === Capacity ===

#[test, expected_failure(abort_code = 19, location = chek::campaign)]
fun entries_stop_at_max_entrants() {
    let (mut sc, clock) = begin();
    sc.next_tx(ADMIN);
    {
        let mut cfg = sc.take_shared<Config>();
        let admin = sc.take_from_sender<config::AdminCap>();
        config::set_limits(&mut cfg, &admin, 2, 2, 2);
        sc.return_to_sender(admin);
        ts::return_shared(cfg);
    };
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    enter_plain(&mut sc, &clock, id, user(1), 0, b"");
    enter_plain(&mut sc, &clock, id, user(2), 0, b"");
    abort 0
}

// === Judged Draw over on-chain entries: the enclave's snapshot must cover exactly the entry list ===

fun onchain_payload(c: &Campaign<SUI>, n: u32, replies_seen: u32, post_author_id: u64, linked: bool): chek::snapshot::SnapshotPayload {
    chek::snapshot::new(
        object::id(c), campaign::post_id(c), campaign::rules_hash(c), campaign::opened_at(c),
        campaign::closes_at(c), campaign::mode(c), campaign::k(c), campaign::max_entrants(c),
        campaign::max_judged(c), campaign::max_replies_read(c), CLOSE + 60_000, n, replies_seen,
        x"1111111111111111111111111111111111111111111111111111111111111111",
        x"2222222222222222222222222222222222222222222222222222222222222222",
        linked, post_author_id, 1,
    )
}

fun judged_with_two_entries(): (Scenario, Clock, ID) {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, JUDGED, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"a drawing");
    enter_plain(&mut sc, &clock, id, user(1), 0, b"words");
    set_time(&mut clock, CLOSE + 120_000);
    (sc, clock, id)
}

fun commit_onchain(sc: &mut Scenario, clock: &Clock, id: ID, n: u32, seen: u32, author: u64, linked: bool) {
    sc.next_tx(OTHER);
    let mut c = take(sc, id);
    let p = onchain_payload(&c, n, seen, author, linked);
    let v = campaign::enclave_version(&c);
    campaign::commit_verified_for_testing(&mut c, object::id_from_address(@0xE1), v, p, b"blob", clock, sc.ctx());
    ts::return_shared(c);
}

#[test]
fun judged_onchain_snapshot_commits_when_it_covers_every_entry() {
    let (mut sc, clock, id) = judged_with_two_entries();
    commit_onchain(&mut sc, &clock, id, 1, 2, 0, true);
    sc.next_tx(OTHER);
    let c = take(&sc, id);
    assert!(campaign::status(&c) == 2);
    ts::return_shared(c);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 10, location = chek::campaign)]
fun judged_onchain_snapshot_must_count_every_entry() {
    let (mut sc, clock, id) = judged_with_two_entries();
    commit_onchain(&mut sc, &clock, id, 1, 1, 0, true);
    abort 0
}

#[test, expected_failure(abort_code = 10, location = chek::campaign)]
fun judged_onchain_snapshot_has_no_post_author() {
    let (mut sc, clock, id) = judged_with_two_entries();
    commit_onchain(&mut sc, &clock, id, 1, 2, 44196397, true);
    abort 0
}

// === Sponsors: anyone can add to the prize; a refund returns each sponsor's own money ===

fun give(sc: &mut Scenario, clock: &Clock, id: ID, who: address, amount: u64) {
    sc.next_tx(who);
    let mut c = take(sc, id);
    let coin = coin::mint_for_testing<SUI>(amount, sc.ctx());
    campaign::sponsor(&mut c, coin, clock, sc.ctx());
    ts::return_shared(c);
}

fun sponsored_draw(min: u64): (Scenario, Clock, ID) {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::allow_sponsors(&mut c, &cap, min);
    let id = launch(&clock, c, cap);
    (sc, clock, id)
}

#[test]
fun sponsors_get_their_own_money_back_when_nobody_enters() {
    let (mut sc, mut clock, id) = sponsored_draw(10);
    give(&mut sc, &clock, id, OTHER, 50);
    give(&mut sc, &clock, id, user(5), 30);
    give(&mut sc, &clock, id, OTHER, 20);
    sc.next_tx(OTHER);
    {
        let c = take(&sc, id);
        assert!(campaign::sponsors(&c) == vector[OTHER, user(5)]);
        assert!(campaign::sponsored(&c) == vector[70, 30]);
        assert!(campaign::pool_value(&c) == 200);
        ts::return_shared(c);
    };
    draw_after_close(&mut sc, &mut clock, id);
    assert!(status(&mut sc, id) == S_SETTLED);
    assert!(sui_of(&mut sc, OTHER) == 70);
    assert!(sui_of(&mut sc, user(5)) == 30);
    assert!(sui_of(&mut sc, ORG) == 100);
    finish(sc, clock);
}

#[test]
fun sponsorship_is_paid_to_the_winner() {
    let (mut sc, mut clock, id) = sponsored_draw(10);
    enter_plain(&mut sc, &clock, id, user(0), 0, b"");
    give(&mut sc, &clock, id, OTHER, 50);
    draw_after_close(&mut sc, &mut clock, id);
    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    campaign::distribute_entry_coin(&mut c, 0, sc.ctx());
    assert!(campaign::status(&c) == S_SETTLED);
    ts::return_shared(c);
    assert!(sui_of(&mut sc, user(0)) == 150);
    assert!(sui_of(&mut sc, OTHER) == 0);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 2, location = chek::campaign)]
fun sponsors_must_be_allowed() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    give(&mut sc, &clock, id, OTHER, 50);
    abort 0
}

#[test, expected_failure(abort_code = 17, location = chek::campaign)]
fun sponsorship_below_the_minimum_is_refused() {
    let (mut sc, clock, id) = sponsored_draw(10);
    give(&mut sc, &clock, id, OTHER, 9);
    abort 0
}

#[test, expected_failure(abort_code = 8, location = chek::campaign)]
fun sponsorship_closes_with_entries() {
    let (mut sc, mut clock, id) = sponsored_draw(10);
    set_time(&mut clock, CLOSE + 1);
    give(&mut sc, &clock, id, OTHER, 50);
    abort 0
}

#[test, expected_failure(abort_code = 4, location = chek::campaign)]
fun sponsors_are_set_in_the_draft() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    campaign::open_entries(&mut c, &cap, &clock);
    campaign::allow_sponsors(&mut c, &cap, 1);
    abort 0
}

// === enter_to: sign with one wallet, get paid to another ===

fun enter_paying(sc: &mut Scenario, clock: &Clock, id: ID, signer: address, payout: address) {
    sc.next_tx(signer);
    let mut c = take(sc, id);
    let t = campaign::begin_entry(&c, sc.ctx());
    let d = coin::zero<SUI>(sc.ctx());
    campaign::enter_to(&mut c, t, d, b"", payout, clock, sc.ctx());
    ts::return_shared(c);
}

#[test]
fun enter_to_pays_the_named_wallet() {
    let (mut sc, mut clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_paying(&mut sc, &clock, id, user(0), user(9));
    sc.next_tx(OTHER);
    {
        let c = take(&sc, id);
        assert!(campaign::entry_at(&c, 0) == user(9));
        assert!(campaign::has_entered(&c, user(0)) && campaign::has_entered(&c, user(9)));
        ts::return_shared(c);
    };
    draw_after_close(&mut sc, &mut clock, id);
    sc.next_tx(OTHER);
    let mut c = take(&sc, id);
    campaign::distribute_entry_coin(&mut c, 0, sc.ctx());
    ts::return_shared(c);
    assert!(sui_of(&mut sc, user(9)) == 100);
    assert!(sui_of(&mut sc, user(0)) == 0);
    finish(sc, clock);
}

#[test, expected_failure(abort_code = 18, location = chek::campaign)]
fun a_payout_wallet_cannot_enter_again() {
    let (mut sc, clock) = begin();
    let (mut c, cap) = draft(&mut sc, &clock, DRAW, 1, COIN);
    fund(&mut sc, &mut c, &cap, 100);
    let id = launch(&clock, c, cap);
    enter_paying(&mut sc, &clock, id, user(0), user(9));
    enter_plain(&mut sc, &clock, id, user(9), 0, b"");
    abort 0
}
