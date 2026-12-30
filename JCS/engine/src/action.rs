use serde::{Deserialize, Serialize};

/// The 17 office cards. Index order is fixed (see `ix`).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Office {
    Chairman,
    Trade,
    Shipping,
    Military,
    /// 0 Bombay, 1 Madras, 2 Bengal
    President(u8),
    GovernorGeneral,
    China,
    /// by region index
    Governor(u8),
}

impl Office {
    pub const COUNT: usize = 17;

    pub fn ix(self) -> usize {
        match self {
            Office::Chairman => 0,
            Office::Trade => 1,
            Office::Shipping => 2,
            Office::Military => 3,
            Office::President(p) => 4 + p as usize,
            Office::GovernorGeneral => 7,
            Office::China => 8,
            Office::Governor(r) => 9 + r as usize,
        }
    }

    pub fn from_ix(i: usize) -> Office {
        match i {
            0 => Office::Chairman,
            1 => Office::Trade,
            2 => Office::Shipping,
            3 => Office::Military,
            4..=6 => Office::President(i as u8 - 4),
            7 => Office::GovernorGeneral,
            8 => Office::China,
            _ => Office::Governor(i as u8 - 9),
        }
    }

    pub fn all() -> impl Iterator<Item = Office> {
        (0..Self::COUNT).map(Office::from_ix)
    }

    pub fn is_governor(self) -> bool {
        matches!(self, Office::Governor(_))
    }

    /// Name as printed on the card (key into bridge_cards.json).
    pub fn name(self) -> String {
        use crate::data::{PRES_NAMES, data};
        match self {
            Office::Chairman => "Chairman".into(),
            Office::Trade => "Director of Trade".into(),
            Office::Shipping => "Manager of Shipping".into(),
            Office::Military => "Military Affairs".into(),
            Office::President(p) => format!("President of {}", PRES_NAMES[p as usize]),
            Office::GovernorGeneral => "Governor General".into(),
            Office::China => "Superintendent of Trade in China".into(),
            Office::Governor(r) => format!("Governor of {}", data().regions[r as usize].name),
        }
    }

    /// Hiring order: ascending number on the back of the card.
    pub fn rank(self) -> u32 {
        crate::data::data()
            .office_def(&self.name())
            .rank
            .unwrap_or(1)
    }
}

/// A transferable enterprise card.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Ent {
    Shipyard(u8),
    Workshop(u8),
    Luxury(u8),
    /// A prestige card that counts as an enterprise (london card id 20..30).
    Prestige(u8),
}

/// A favor printed on the Crown's family board (2 players).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Trade {
    /// Give the Crown an enterprise.
    Give(Ent),
    /// Take a shipyard, workshop or luxury from the Crown.
    Take(Ent),
    /// Give the Crown £3.
    Cash,
    /// Easy only: remove a promise card you hold from the game.
    RemovePromise { guarantor: u8, kind: u8 },
    /// Handbook p.3, during Hiring: give the Crown £1 while it holds a majority of Company shares.
    Pound,
    /// Handbook p.3, during Hiring: give the Crown one of your Company shares.
    GiveShare,
    /// Give the Crown a Company share created this turn.
    GiveImmatureShare,
    /// Handbook p.3, during Hiring: take one of the Crown's Company shares.
    TakeShare,
    /// Take a Company share created this turn from the Crown.
    TakeImmatureShare,
}

/// A Crown Handbook favor a player buys with promise cubes before the Crown acts (2 players).
#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PaidFavor {
    /// The Crown makes this choice instead of its own. Done: it sends no more Special Envoys (p.6),
    /// takes no Administer action (p.10), buys no Local Alliance (p.11) or does not deploy again
    /// (p.12).
    Choose(Box<Action>),
    /// p.2 London Season: take £1 from the Crown's family treasury.
    TakeCash,
    /// p.2 Prestige Cards: take this enterprise prestige card (London card id) from the Crown.
    TakePrestige(u8),
    /// p.2 Prestige Cards: take one of the Crown's blackmail cards, unseen.
    TakeBlackmail,
    /// The Crown gives the consent it is asked for: p.3 fitting a Crown ship, buying back a
    /// Crown ship, a hostile takeover, Nepotism; p.4 more Company Debt; p.11 a Local Alliance.
    Consent,
    /// The Crown makes one investment in your firm: p.3, bull and stag; p.14 in an emergency.
    Invest,
    /// p.3: the Crown, about to elect itself Chairman, elects you.
    Bribe,
    /// p.3: as many of the Crown's Company shares as `cubes` back your election as Chairman.
    Support,
    /// p.3: you make the Crown's hiring decision.
    Hire,
    /// p.5: the Crown Chairman asks for one more Company Debt advance.
    MoreDebt,
    /// p.5: the Crown Chairman asks for one less Company Debt advance.
    LessDebt,
    /// p.5: £3 (or less) of the Company Balance goes to this office before the Crown's next step.
    Allocate { office: Office, amount: u8 },
    /// p.6 and p.9: the Crown does not make this transfer, which still counts as one of its two.
    Prevent(Box<Action>),
    /// The Crown needs one more die to act: p.7 Govern, p.10 Administer, p.12 Deploy, p.13 Trade
    /// and Trade in China.
    MoreDice,
    /// The Crown needs one less die to act.
    LessDice,
    /// p.7: the result of the Crown's successful Govern action.
    Govern(GovernResult),
    /// p.8: the Crown fits one of your ships before any other.
    Fit,
    /// p.8: the Crown buys this many Company ships.
    CompanyShips(u8),
    /// p.8: the Crown leaves £2 unspent.
    LeaveUnspent,
    /// p.8: one of the ships the Crown fits, buys or leases goes to this sea zone (or China).
    SendShip(u8),
    /// p.11: the Crown Commander buys this Local Alliance besides its own.
    AnotherAlly(u8),
    /// p.12: the Crown Commander may deploy once more.
    DeployAgain,
    /// p.12: before its Deploy roll, the Crown readies these pieces and exhausts others of the
    /// same value.
    Exchange { ready: Vec<Unit>, exhaust: Vec<Unit> },
    /// p.14: the Crown Chairman pays one more dividend.
    MoreDividends,
    /// p.14: the Crown Chairman pays one less dividend.
    LessDividends,
    /// v17 [SOLO ONLY]: pay the firm's value in promise cubes so the Crown does not invest.
    DenyInvestment,
}

/// What a Crown Governor General does with a successful Govern action (handbook p.7).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GovernResult {
    Tax,
    Ships,
    Regiments,
}

/// A family action (and the opportunity marker spaces).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FamAct {
    Writer,
    Officer,
    Luxury,
    Shipyard,
    Workshop,
    Share,
}

/// A movable piece for the Director of Trade and Military Affairs.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Piece {
    /// A writer of this family, in a Presidency box.
    Writer(u8),
    /// A player ship (shipyard id) in a sea zone.
    Ship(u8),
    CompanyShip,
    ExtraShip,
    /// An officer of this family in an Army.
    Officer(u8),
    Regiment,
}

/// A position within a Presidency's operations.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PresPos {
    Trade,
    Commander,
    Governor(u8),
}

/// A unit a Commander (or stand-in) exhausts.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Unit {
    Officer(u8),
    Regiment,
    Ally(u8),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Dir {
    For,
    Against,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RetireFrom {
    Pensioner,
    /// The firm special retirement (a piece from the supply).
    Firm,
}

/// Anything a player can send. Decision answers first, then binding transfers
/// (legal for any player at any time while the game is not over).
#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    // --- binding transfers (negotiation) ---
    GiveCash {
        from: u8,
        to: u8,
        amount: u32,
    },
    GiveEnterprise {
        from: u8,
        to: u8,
        item: Ent,
    },
    GiveBlackmail {
        from: u8,
        to: u8,
        card: u8,
    },
    GiveShare {
        from: u8,
        to: u8,
    },
    GiveImmatureShare {
        from: u8,
        to: u8,
    },
    GiveFirmShare {
        from: u8,
        to: u8,
        manager: u8,
    },
    /// Call in a promise card (only "take £2 or less from me" has an effect).
    CallPromise {
        guarantor: u8,
        kind: u8,
    },
    GivePromise {
        from: u8,
        to: u8,
        guarantor: u8,
        kind: u8,
    },
    /// 2 players: Crown promise cubes from one player to the other.
    GiveCubes {
        from: u8,
        to: u8,
        amount: u8,
    },
    /// 2 players: the Player Button holder hands it to the other player.
    GiveButton {
        from: u8,
        to: u8,
    },
    /// 2 players: a favor on the Crown's family board, for `cubes` promise cubes: gained when
    /// positive, paid when negative.
    CrownTrade {
        seat: u8,
        trade: Trade,
        cubes: i8,
    },
    /// An offer from `from` that `to` accepted: `give` goes to `to` and `take` comes back, all or
    /// nothing. The server commits it for a stored offer only.
    Deal {
        from: u8,
        to: u8,
        give: Vec<Action>,
        take: Vec<Action>,
    },
    // --- generic answers ---
    /// 2 players: buy a Crown Handbook favor for `cubes` promise cubes.
    BuyFavor {
        favor: PaidFavor,
        cubes: u8,
    },
    /// 2 players: buy no favor, and do not ask again this phase.
    SkipFavors,
    /// v20: every sealed Firms plan of a round, logged by the server when the last one is in.
    FirmPlans(Vec<(u8, Vec<Action>)>),
    Done,
    Yes,
    No,
    Seat(u8),
    Amount(u32),
    /// Chairman: take one more Company Debt step while allocating.
    TakeDebt,
    Region(u8),
    Order(u8),
    Office(Office),
    Zone(u8),
    Army(u8),
    Law(u8),
    Card(u8),
    // --- retirement / London Season ---
    Retire {
        prize: u8,
        from: RetireFrom,
        letters: bool,
    },
    TakeCard(u8),
    DiscardCard(u8),
    TakeDeckTop,
    // --- family ---
    Family(FamAct),
    Writer {
        presidency: u8,
    },
    ShareSlot(u8),
    /// Take the piece from this prize box because the supply is empty.
    FromPrize(u8),
    // --- hiring ---
    Hire {
        from: Cand,
    },
    PlayHiringPreference {
        from: Cand,
    },
    // --- company operation ---
    Move {
        piece: Piece,
        from: u8,
        to: u8,
    },
    Act(PresPos),
    FitShip {
        owner: u8,
        zone: u8,
    },
    LeaseShip(u8),
    BuyCompanyShip(u8),
    Assign {
        army: u8,
    },
    Appoint {
        army: u8,
        seat: u8,
    },
    Declare(u8),
    Exhaust(Unit),
    Roll,
    BuyAlly(u8),
    Place {
        owner: u8,
        order: u8,
    },
    Administer,
    Tax {
        to_company: bool,
    },
    BuildShip,
    Regiment,
    Dividend,
    // --- parliament ---
    Cast {
        dir: Dir,
        cash: u32,
    },
    UseVoter(Dir, VoteItem),
    /// Cast votes against on behalf of another seat that already voted against (it must consent).
    Coalition {
        to: u8,
        cash: u32,
    },
    DrawLaw,
    Select(u8),
    Policy(u8),
    Return(TaxItem),
    PayOne,
    // --- blackmail ---
    Play(u8),
    // --- firms ---
    FormFirm {
        with: Source,
    },
    Invest {
        manager: u8,
        with: Source,
    },
    FirmShip {
        manager: u8,
        owner: u8,
    },
    Buyback {
        manager: u8,
        ship: u8,
    },
    Takeover {
        manager: u8,
    },
    Merge {
        with: u8,
    },
    /// A negotiated merger of the proposer and two or more other firms (v16).
    MergeMany {
        with: Vec<u8>,
    },
    Dissolve {
        manager: u8,
    },
    Strategy {
        zone: Option<u8>,
        cash: u32,
    },
    Fill(u8),
}

/// What a firm formation or investment spends.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    CompanyShare,
    Workshop(u8),
}

/// Candidate piece for hiring.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cand {
    pub owner: u8,
    pub from: CandFrom,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CandFrom {
    Office(Office),
    Writer(u8),
    Officer(u8),
    Commander(u8),
    Training,
    Share,
}

/// A voting asset (rotated when used).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VoteItem {
    Ent(Ent),
}

/// Something returned when a tax cannot be paid.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaxItem {
    Ent(Ent),
    Share,
    /// The Chairman's own share slot.
    ChairShare,
    Prize(u8),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// 2-player setup: the drawn setup card given to the Crown (Card).
    SetupDraft,
    /// 2 players: buy Crown Handbook favors before the Crown acts (BuyFavor), or pass (Done).
    CrownFavor,
    // turn start / vote
    DeregCall,
    Vote,
    VoteMore,
    /// A coalition partner consents (or not) to votes cast on its behalf.
    CoalitionConsent,
    ChooseLaw,
    OldIdeas,
    Impeach,
    PickPolicy,
    PowerSwap,
    TaxCollectors,
    TaxCollectorsConsent,
    NewPm,
    TaxPay,
    WarShips,
    WarOfficers,
    // london
    Retire,
    Prestige,
    Compliance,
    /// The holder of "take my London card" may pick in the guarantor's place.
    LondonPromise,
    // family
    FamilyPick,
    FamilyBuy,
    FamilyExtra,
    // firms
    FirmsAct,
    FirmConsent,
    /// v20: planned steps that cannot both happen: whose goes first (Seat).
    FirmClash,
    FirmStrategy,
    FirmFill,
    /// Tied initiative: pick who fills orders next.
    FillOrder,
    FirmEmergency,
    /// A firm facing dissolution may propose an emergency merger.
    FirmMerge,
    /// Out of family pieces: which prize box gives the piece (FromPrize).
    TakePiece,
    /// Events: re-choose which allies a successful defence exhausted (Amount = bitmask).
    DefenceChoice,
    FirmDividend,
    /// v16: a shareholder chooses how many of their shares to forgo on this dividend (Amount).
    FirmDividendForgo,
    /// v16: the manager consents to a non-manager shareholder forgoing shares (Yes/No).
    FirmDividendConsent,
    /// The manager chooses how much of the expenses come out of the London treasury.
    FirmPayFrom,
    /// After a merger: whose share leaves a firm that has more than ten.
    MergeDrop,
    /// Equal-value merger: the players choose which firm is primary.
    MergePrimary,
    // hiring
    Hire,
    HireConsent,
    /// v16: the holder of Stock Broker allows another seat to use it for one share purchase.
    StockBrokerConsent,
    /// The hirer may spend a nepotism-consent promise instead of asking its guarantor.
    HirePromise,
    HirePreference,
    ChairmanSupport,
    ChairmanPick,
    // operation
    ChairmanDebt,
    DebtConsent,
    ChairmanAllocate,
    Envoy,
    EnvoyChoose,
    EnvoyMove,
    Shipping,
    MilitaryMove,
    MilitaryAssign,
    MilitaryAppoint,
    PresOrder,
    TradeDeclare,
    TradeSpend,
    TradePlace,
    AllyApprove,
    AllyBuy,
    DeployTarget,
    DeployExhaust,
    Administer,
    AdministerChoose,
    GovernSpend,
    GovernChoose,
    /// Governor General's Tax: which Company region gets the unrest.
    GovernRegion,
    ChinaTrade,
    BoardOfControl,
    MilitaryOversight,
    OversightAppoint,
    /// The holder of "take my officeholder's bonus" may claim the bonus just earned.
    BonusPromise,
    /// Nepotism: another officer owner in the army consents to the Prime Minister's own appointment.
    OversightConsent,
    // revenue / events
    RoyalProtection,
    Dividends,
    /// Upkeep: pay one prize now, or return its family member.
    UpkeepPay,
    // blackmail
    BlackmailWindow,
    BlackmailCancel,
    Over,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct Decision {
    /// The seat that must answer (None when the game is over).
    pub seat: Option<u8>,
    pub kind: Kind,
    /// The Crown, when the Player Button holder answers in its place.
    #[serde(default)]
    pub proxy: Option<u8>,
}
