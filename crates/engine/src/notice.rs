use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum NoticeCode {
    #[serde(rename = "circuit.broken")]
    CircuitBroken,
    #[serde(rename = "circuit.incomplete")]
    CircuitIncomplete,
    #[serde(rename = "circuit.noGround")]
    CircuitNoGround,
    #[serde(rename = "circuit.overloaded")]
    CircuitOverloaded,
    #[serde(rename = "circuit.shortCircuit")]
    CircuitShortCircuit,
}

/// The app translates `code`; `message` is English, for developers and AI agents.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Notice {
    pub code: NoticeCode,
    pub part: String,
    pub message: String,
    /// Name of the property whose limit was exceeded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<&'static str>,
    /// The only reason is that a switch is open.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub switched: bool,
}

impl Notice {
    pub fn new(code: NoticeCode, part: &str, message: impl Into<String>) -> Self {
        Self {
            code,
            part: part.to_owned(),
            message: message.into(),
            limit: None,
            switched: false,
        }
    }
}
