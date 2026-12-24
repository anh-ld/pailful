use nsh_core::prelude::*;
use security_framework::{
    base::Error,
    os::macos::code_signing::{Flags, SecCode, SecRequirement, SecStaticCode},
    passwords,
};
use std::sync::LazyLock;

const NOT_FOUND: i32 = -25300;
const OTHER_OWNER: i32 = -25244;
const UNSIGNED: i32 = -67062;

/// Whether the app runs its own code. The Keychain knows only the executable, which
/// another program could start with other code to read the secrets.
/// shortcut: a file swapped in the moment after this check still runs, use a Developer ID once there is one.
static GENUINE: LazyLock<bool> = LazyLock::new(|| {
    ["NSH_APP_DIR", "NSH_CHUNK_DIR"]
        .iter()
        .all(|name| std::env::var_os(name).is_none())
        && match intact() {
            Ok(()) => true,
            // A development build on an Intel Mac. The Keychain doesn't take it for the signed app.
            Err(error) => error.code() == UNSIGNED,
        }
});

/// Checks the signature of the app on disk, its resources included.
fn intact() -> Result<(), Error> {
    let bundle = SecCode::for_self(Flags::NONE)?.path(Flags::NONE)?;
    let anything: SecRequirement = "always".parse()?;
    SecStaticCode::from_path(&bundle, Flags::NONE)?
        .check_validity(Flags::STRICT_VALIDATE, &anything)
}

fn genuine() -> Result<(), String> {
    GENUINE
        .then_some(())
        .ok_or_else(|| "the app was changed".into())
}

/// Keychain items made by the app itself, so macOS asks before another program reads them.
#[module]
pub struct Keychain;

#[module]
impl Keychain {
    /// Adds the secret, or replaces the one there is. False when that one belongs to another build.
    pub async fn set(service: String, account: String, secret: String) -> Result<bool, String> {
        genuine()?;
        blocking(move || {
            match passwords::set_generic_password(&service, &account, secret.as_bytes()) {
                Ok(()) => Ok(true),
                Err(error) if error.code() == OTHER_OWNER => Ok(false),
                Err(error) => Err(error.to_string()),
            }
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The secret, or null when there is none.
    pub async fn get(service: String, account: String) -> Result<Option<String>, String> {
        genuine()?;
        blocking(
            move || match passwords::get_generic_password(&service, &account) {
                Ok(bytes) => String::from_utf8(bytes)
                    .map(Some)
                    .map_err(|error| error.to_string()),
                Err(error) if error.code() == NOT_FOUND => Ok(None),
                Err(error) => Err(error.to_string()),
            },
        )
        .await
        .map_err(|error| error.to_string())?
    }
}

#[native_module("pailful-keychain")]
fn native(registry: &mut Registry) {
    // Now, before the app's code is loaded.
    LazyLock::force(&GENUINE);
    registry.module::<Keychain>();
}
