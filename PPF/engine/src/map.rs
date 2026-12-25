//! The six-location map and its eight connections.
//!
//! Checked against the mounted board scan: Transcaspian links Persia, Herat and
//! Kabul; Persia-Herat; Herat links Kabul and Kandahar; Punjab links Kabul
//! (Khyber) and Kandahar (Bolan). Kabul and Kandahar are not linked.

pub const LOCATIONS: usize = 6;
pub const CONNECTIONS: usize = 8;

pub const LOCATION_NAMES: [&str; LOCATIONS] = [
    "Transcaspian",
    "Persia",
    "Herat",
    "Kabul",
    "Kandahar",
    "Punjab",
];

pub const CONNECTION_ENDS: [(u8, u8); CONNECTIONS] = [
    (0, 1), // Transcaspian - Persia
    (0, 2), // Transcaspian - Herat
    (0, 3), // Transcaspian - Kabul
    (1, 2), // Persia - Herat
    (2, 3), // Herat - Kabul
    (2, 4), // Herat - Kandahar
    (3, 5), // Kabul - Punjab
    (4, 5), // Kandahar - Punjab
];

pub fn other_end(connection: u8, location: u8) -> u8 {
    let (a, b) = CONNECTION_ENDS[connection as usize];
    if a == location { b } else { a }
}

pub fn connections_at(location: u8) -> impl Iterator<Item = u8> {
    (0..CONNECTIONS as u8).filter(move |&c| {
        let (a, b) = CONNECTION_ENDS[c as usize];
        a == location || b == location
    })
}

pub fn adjacent_locations(location: u8) -> impl Iterator<Item = u8> {
    connections_at(location).map(move |c| other_end(c, location))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connections_are_symmetric() {
        for connection in 0..CONNECTIONS as u8 {
            let (a, b) = CONNECTION_ENDS[connection as usize];
            assert_ne!(a, b);
            assert_eq!(other_end(connection, a), b);
            assert_eq!(other_end(connection, b), a);
            assert!(connections_at(a).any(|c| c == connection));
            assert!(connections_at(b).any(|c| c == connection));
        }
    }
}
