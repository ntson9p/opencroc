use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum ErrorCode {
    #[serde(rename = "circuit.badConnection")]
    BadConnection,
    #[serde(rename = "circuit.conflict")]
    CircuitConflict,
    #[serde(rename = "circuit.tooFast")]
    CircuitTooFast,
    #[serde(rename = "circuit.unsolved")]
    CircuitUnsolved,
    #[serde(rename = "engine.badInput")]
    BadInput,
    #[serde(rename = "engine.badSnapshot")]
    BadSnapshot,
    #[serde(rename = "engine.badValue")]
    BadValue,
    #[serde(rename = "engine.crashed")]
    Crashed,
    #[serde(rename = "engine.missingProperty")]
    MissingProperty,
    #[serde(rename = "engine.notModelled")]
    NotModelled,
    #[serde(rename = "engine.unknownPart")]
    UnknownPart,
    #[serde(rename = "engine.unknownQuantity")]
    UnknownQuantity,
    #[serde(rename = "engine.unknownSubject")]
    UnknownSubject,
}

impl ErrorCode {
    pub const ALL: [Self; 13] = [
        Self::BadConnection,
        Self::CircuitConflict,
        Self::CircuitTooFast,
        Self::CircuitUnsolved,
        Self::BadInput,
        Self::BadSnapshot,
        Self::BadValue,
        Self::Crashed,
        Self::MissingProperty,
        Self::NotModelled,
        Self::UnknownPart,
        Self::UnknownQuantity,
        Self::UnknownSubject,
    ];
}

/// The app translates `code`; `message` is English, for developers and AI agents.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct EngineError {
    pub code: ErrorCode,
    pub message: String,
    /// The part to highlight, if one part is responsible.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
}

impl EngineError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            part: None,
        }
    }

    pub fn at(mut self, part: &str) -> Self {
        self.part = Some(part.to_owned());
        self
    }
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for EngineError {}

#[cfg(test)]
mod tests {
    use super::*;

    /// The app checks its translations against the same file.
    #[test]
    fn the_shared_list_of_codes_is_complete() {
        let listed: Vec<String> =
            serde_json::from_str(include_str!("../../../data/engine-errors.json")).unwrap();
        let ours: Vec<String> = ErrorCode::ALL
            .iter()
            .map(|code| serde_json::from_value(serde_json::to_value(code).unwrap()).unwrap())
            .collect();
        assert_eq!(ours, listed);
    }
}
