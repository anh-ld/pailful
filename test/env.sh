# Sourced by test scripts: an isolated home with its own default keychain. Stops when isolation fails.
E2E="$PWD/.e2e"
NSH=$(command -v nsh)
REAL_HOME=$HOME
rm -rf "$E2E/files"
mkdir -p "$E2E/home/Library/Keychains" "$E2E/home/Library/Preferences" "$E2E/files"
# Rust stays where it is installed: nsh builds the Keychain module with it.
isolated() { env HOME="$E2E/home" CFFIXED_USER_HOME="$E2E/home" CARGO_HOME="${CARGO_HOME:-$REAL_HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$REAL_HOME/.rustup}" "$@"; }
KEYCHAIN="$E2E/home/Library/Keychains/test.keychain-db"
if [ ! -f "$KEYCHAIN" ]; then
  isolated security create-keychain -p test "$KEYCHAIN"
  isolated security default-keychain -s "$KEYCHAIN"
fi
isolated security unlock-keychain -p test "$KEYCHAIN"
isolated security set-keychain-settings "$KEYCHAIN"
case "$(isolated security default-keychain)" in
  *"$KEYCHAIN"*) ;;
  *) echo "The test keychain is not the default one; stopping before anything is saved." >&2; exit 1 ;;
esac
