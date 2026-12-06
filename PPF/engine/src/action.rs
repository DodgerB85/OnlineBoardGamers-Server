use crate::cards::Empire;
use serde::{Deserialize, Serialize};

/// The eight Special Actions printed on cards. Impacts are not actions.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Ability {
    Assassinate,
    Travel,
    CounterEspionage,
    Bribe,
    Commerce,
    Gifts,
    Tax,
    Campaign,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Left,
    Right,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SpyZone {
    Center,
    Patriot,
    Prize,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BandKind {
    Patriot,
    Prize,
}

/// A unit removed by a Campaign attack.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    /// One army of the defending empire in the chosen location.
    Army,
    /// One tribe belonging to this player in the chosen location.
    Tribe(u8),
    /// One road of the defending empire on this connection.
    Road(u8),
}

/// A unit the player gives up when the supply is full or a Leveraged
/// shortfall must be paid.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecycleSource {
    /// One of the player's tribes in this location.
    Tribe(u8),
    /// One of the player's spies on this card, in this zone.
    Spy { card: u8, zone: SpyZone },
    /// The player's cube on this gift slot.
    Gift(u8),
    /// One army of the player's loyalty empire in this location.
    Army(u8),
    /// One road of the player's loyalty empire on this connection.
    Road(u8),
}

/// Every accepted action. Most variants are answers to the current
/// `DecisionKind`; a few (`Purchase`, `Play`, `Discard`, `Ability`, `Done`)
/// belong to the turn menu.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    /// Setup: choose one of the two empires on the dealt Loyalty card.
    Loyalty(Empire),
    Purchase {
        row: u8,
        col: u8,
    },
    Play {
        card: u8,
        side: Side,
    },
    Discard {
        card: u8,
    },
    Ability {
        card: u8,
        ability: Ability,
    },
    /// A tableau card (bribe/assassinate/counter target).
    Card(u8),
    /// A market slot (commerce/bonus rupee).
    Market {
        row: u8,
        col: u8,
    },
    Location(u8),
    Connection(u8),
    Empire(Empire),
    Player(u8),
    Amount(u8),
    Slot(u8),
    Side(Side),
    Band(BandKind),
    /// One of your spies on a card, by zone.
    Spy {
        card: u8,
        zone: SpyZone,
    },
    /// One enemy spy on the current target card.
    RemoveSpy {
        player: u8,
        zone: SpyZone,
    },
    Attack(Target),
    /// Travel one card: -1 or 1 along the tableau track.
    Step(i8),
    Recycle(RecycleSource),
    /// Proposal from the current player to another seat: give rupees and/or a
    /// hand card, subject to the recipient's yes/no.
    Offer(u8),
    Yes,
    No,
    Done,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DecisionKind {
    SetupLoyalty,
    Turn,
    PlayRoads,
    BonusRupee,
    CleanupDiscard,
    PurgeCard,
    PurgeDisposition,
    TravelStart,
    TravelStep,
    TravelBand,
    CounterTarget,
    CounterSpy,
    BribeTarget,
    BribeSide,
    BribeLoyalty,
    AssassinTarget,
    AssassinSpy,
    TakePrize,
    CommerceTake,
    GiftSlot,
    TaxTake,
    TaxAmount,
    CampaignLocation,
    CampaignMove,
    CampaignCount,
    CampaignDefender,
    CampaignAttack,
    Overthrow,
    BadalSpend,
    BadalTake,
    BadalSource,
    LeveragedChoice,
    Recycle,
    HoneymoonCard,
    HoneymoonDisposition,
    CampaignConsent,
    ConsentResponse,
    OfferRupees,
    OfferCard,
    OfferResponse,
    PlayPay,
    DiscountAmount,
    DiscountResponse,
}

/// Who must choose next and what kind of choice it is.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Decision {
    pub player: u8,
    pub kind: DecisionKind,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn action_json_shapes() {
        for (action, json) in [
            (Action::Done, r#""done""#),
            (Action::Loyalty(Empire::Russia), r#"{"loyalty":"russia"}"#),
            (
                Action::Purchase { row: 1, col: 5 },
                r#"{"purchase":{"row":1,"col":5}}"#,
            ),
            (
                Action::Play {
                    card: 12,
                    side: Side::Left,
                },
                r#"{"play":{"card":12,"side":"left"}}"#,
            ),
            (
                Action::Ability {
                    card: 4,
                    ability: Ability::Travel,
                },
                r#"{"ability":{"card":4,"ability":"travel"}}"#,
            ),
            (Action::Card(7), r#"{"card":7}"#),
            (
                Action::Spy {
                    card: 4,
                    zone: SpyZone::Prize,
                },
                r#"{"spy":{"card":4,"zone":"prize"}}"#,
            ),
            (
                Action::Attack(Target::Tribe(2)),
                r#"{"attack":{"tribe":2}}"#,
            ),
            (Action::Attack(Target::Army), r#"{"attack":"army"}"#),
            (Action::Offer(1), r#"{"offer":1}"#),
            (
                Action::Recycle(RecycleSource::Tribe(0)),
                r#"{"recycle":{"tribe":0}}"#,
            ),
            (
                Action::Recycle(RecycleSource::Army(0)),
                r#"{"recycle":{"army":0}}"#,
            ),
            (
                Action::Recycle(RecycleSource::Spy {
                    card: 7,
                    zone: SpyZone::Center,
                }),
                r#"{"recycle":{"spy":{"card":7,"zone":"center"}}}"#,
            ),
        ] {
            assert_eq!(serde_json::to_string(&action).unwrap(), json);
        }
    }

    #[test]
    fn action_json_round_trips() {
        for action in [
            Action::Done,
            Action::Loyalty(Empire::Russia),
            Action::Purchase { row: 1, col: 5 },
            Action::Play {
                card: 12,
                side: Side::Left,
            },
            Action::Ability {
                card: 4,
                ability: Ability::Travel,
            },
            Action::Spy {
                card: 4,
                zone: SpyZone::Prize,
            },
            Action::Attack(Target::Road(3)),
        ] {
            let json = serde_json::to_string(&action).unwrap();
            assert_eq!(serde_json::from_str::<Action>(&json).unwrap(), action);
        }
    }
}
