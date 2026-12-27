//! Bitcoin addresses: which are valid, on which chains, and the script each one pays.

use bech32::segwit;
use sha2::{Digest, Sha256};

#[derive(Clone)]
pub struct Address {
    /// As Bitcoin writes it: a segwit address in lower case.
    pub text: String,
    /// The script type, by Bitcoin's name.
    pub kind: &'static str,
    script: Vec<u8>,
    /// By the names in `getblockchaininfo`.
    chains: &'static [&'static str],
}

const MAIN: &[&str] = &["main"];
const REGTEST: &[&str] = &["regtest"];
const PUBLIC_TEST: &[&str] = &["test", "testnet4", "signet"];
const ANY_TEST: &[&str] = &["test", "testnet4", "signet", "regtest"];

impl Address {
    pub fn parse(text: &str) -> Option<Self> {
        Self::segwit(text).or_else(|| Self::base58(text))
    }

    pub fn is_on(&self, chain: &str) -> bool {
        self.chains.contains(&chain)
    }

    /// The Electrum protocol's name for the script: its SHA-256, reversed, in hex.
    pub fn script_hash(&self) -> String {
        Sha256::digest(&self.script)
            .iter()
            .rev()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    fn segwit(text: &str) -> Option<Self> {
        let (prefix, version, program) = segwit::decode(text).ok()?;
        let version = version.to_u8();
        let mut script = vec![
            if version == 0 { 0 } else { 0x50 + version },
            program.len() as u8,
        ];
        script.extend(&program);
        Some(Self {
            text: text.to_lowercase(),
            kind: match (version, program.as_slice()) {
                (0, program) if program.len() == 20 => "witness_v0_keyhash",
                (0, _) => "witness_v0_scripthash",
                (1, program) if program.len() == 32 => "witness_v1_taproot",
                (1, [0x4e, 0x73]) => "anchor",
                _ => "witness_unknown",
            },
            script,
            chains: match prefix.to_lowercase().as_str() {
                "bc" => MAIN,
                "tb" => PUBLIC_TEST,
                "bcrt" => REGTEST,
                _ => return None,
            },
        })
    }

    fn base58(text: &str) -> Option<Self> {
        let payload = bs58::decode(text).with_check(None).into_vec().ok()?;
        let (&version, hash) = payload.split_first()?;
        if hash.len() != 20 {
            return None;
        }
        let (kind, chains) = match version {
            0x00 => ("pubkeyhash", MAIN),
            0x05 => ("scripthash", MAIN),
            0x6f => ("pubkeyhash", ANY_TEST),
            0xc4 => ("scripthash", ANY_TEST),
            _ => return None,
        };
        // DUP HASH160 <hash> EQUALVERIFY CHECKSIG, or HASH160 <hash> EQUAL.
        let (before, after): (&[u8], &[u8]) = if kind == "pubkeyhash" {
            (&[0x76, 0xa9, 20], &[0x88, 0xac])
        } else {
            (&[0xa9, 20], &[0x87])
        };
        Some(Self {
            text: text.into(),
            kind,
            script: [before, hash, after].concat(),
            chains,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    #[test]
    fn published_addresses_and_their_scripts() {
        for (text, chain, kind, script) in [
            // The first block's coinbase key, and a P2SH address from BIP16's era.
            (
                "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
                "main",
                "pubkeyhash",
                "76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac",
            ),
            (
                "3P14159f73E4gFr7JterCCQh9QjiTjiZrG",
                "main",
                "scripthash",
                "a914e9c3dd0c07aac76179ebc76a6c78d4d67c6c160a87",
            ),
            (
                "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn",
                "regtest",
                "pubkeyhash",
                "76a914243f1394f44554f4ce3fd68649c19adc483ce92488ac",
            ),
            (
                "2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc",
                "signet",
                "scripthash",
                "a9144e9f39ca4688ff102128ea4ccda34105324305b087",
            ),
            // BIP173 and BIP350.
            (
                "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4",
                "main",
                "witness_v0_keyhash",
                "0014751e76e8199196d454941c45d1b3a323f1433bd6",
            ),
            (
                "tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7",
                "testnet4",
                "witness_v0_scripthash",
                "00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262",
            ),
            (
                "bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y",
                "main",
                "witness_unknown",
                "5128751e76e8199196d454941c45d1b3a323f1433bd6751e76e8199196d454941c45d1b3a323f1433bd6",
            ),
            ("BC1SW50QGDZ25J", "main", "witness_unknown", "6002751e"),
            (
                "bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs",
                "main",
                "witness_unknown",
                "5210751e76e8199196d454941c45d1b3a323",
            ),
            (
                "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0",
                "main",
                "witness_v1_taproot",
                "512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
            ),
            ("bc1pfeessrawgf", "main", "anchor", "51024e73"),
        ] {
            let address = Address::parse(text).expect(text);
            assert!(address.is_on(chain), "{text}");
            assert_eq!(
                (address.kind, hex(&address.script).as_str()),
                (kind, script),
                "{text}"
            );
        }
    }

    #[test]
    fn script_hash_from_the_electrum_documentation() {
        let address = Address::parse("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa").unwrap();
        assert_eq!(
            address.script_hash(),
            "8b01df4e368ea28f8dc0423bcf7a4923e3a12d307c875e47a0cfbf90b5c39161"
        );
    }

    #[test]
    fn refuses_what_is_not_an_address() {
        for text in [
            "",
            "satoshi",
            "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb",
            "1a1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
            "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5",
            "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3T4",
            // BIP350's invalid list: wrong checksum for the version, bad program, unknown prefix.
            "tc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq5zuyut",
            "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd",
            "BC1S0XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ54WELL",
            "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh",
            "bc1p38j9r5y49hruaue7wxjce0updqjuyyx0kh56v8s25huc6995vvpql3jow4",
            "BC130XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ7ZWS8R",
            "bc1pw5dgrnzv",
            "BC1QR508D6QEJXTDG4Y5R3ZARVARYV98GJ9P",
            "bc1gmk9yu",
        ] {
            assert!(Address::parse(text).is_none(), "{text}");
        }
    }

    #[test]
    fn an_address_belongs_to_its_chain() {
        for (text, on, off) in [
            ("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", MAIN, ANY_TEST),
            ("mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn", ANY_TEST, MAIN),
            (
                "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx",
                PUBLIC_TEST,
                REGTEST,
            ),
        ] {
            let address = Address::parse(text).unwrap();
            assert!(on.iter().all(|chain| address.is_on(chain)), "{text}");
            assert!(!off.iter().any(|chain| address.is_on(chain)), "{text}");
        }
    }
}
