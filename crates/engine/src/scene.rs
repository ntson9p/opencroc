use crate::{EngineError, ErrorCode};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One scene, with every property filled in. The app adds default values
/// before calling an engine, so a missing property is always a mistake.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SceneInput {
    pub subject: String,
    #[serde(default)]
    pub seed: u64,
    #[serde(default)]
    pub settings: BTreeMap<String, Value>,
    pub parts: Vec<PartInput>,
    #[serde(default)]
    pub connections: Vec<(String, String)>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PartInput {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub props: BTreeMap<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Value {
    Flag(bool),
    Number(f64),
    Text(String),
}

impl PartInput {
    /// Reads a number and checks its limits.
    pub fn number(&self, name: &str, min: f64, max: f64) -> Result<f64, EngineError> {
        let value = self.props.get(name).ok_or_else(|| {
            EngineError::new(
                ErrorCode::MissingProperty,
                format!("Part '{}' has no value for '{name}'.", self.id),
            )
            .at(&self.id)
        })?;
        match value {
            Value::Number(x) if (min..=max).contains(x) => Ok(*x),
            _ => Err(EngineError::new(
                ErrorCode::BadValue,
                format!(
                    "'{name}' of part '{}' must be a number from {min} to {max}.",
                    self.id
                ),
            )
            .at(&self.id)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(json: &str) -> PartInput {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn checks_numbers() {
        let p = part(r#"{"id":"a","type":"t","props":{"x":2,"on":true}}"#);
        assert_eq!(p.number("x", 0.0, 5.0), Ok(2.0));
        let code = |r: Result<f64, EngineError>| r.unwrap_err().code;
        assert_eq!(code(p.number("x", 3.0, 5.0)), ErrorCode::BadValue);
        assert_eq!(code(p.number("on", 0.0, 5.0)), ErrorCode::BadValue);
        assert_eq!(code(p.number("y", 0.0, 5.0)), ErrorCode::MissingProperty);
    }

    #[test]
    fn numbers_survive_being_saved_and_read() {
        let mut rng = 1u64;
        for _ in 0..20_000 {
            rng = rng.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            let x = f64::from_bits(rng);
            if x.is_finite() {
                let text = serde_json::to_string(&x).unwrap();
                let back: f64 = serde_json::from_str(&text).unwrap();
                assert_eq!(back.to_bits(), x.to_bits(), "{text}");
            }
        }
    }
}
