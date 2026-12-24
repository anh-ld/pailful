# Sourced by test scripts: an isolated home with its own default keychain. Stops when isolation fails.
E2E="$PWD/.e2e"
NSH=$(command -v nsh)
REAL_HOME=$HOME
rm -rf "$E2E/files"
mkdir -p "$E2E/home/Library/Keychains" "$E2E/home/Library/Preferences" "$E2E/files"
isolated() { env HOME="$E2E/home" CFFIXED_USER_HOME="$E2E/home" PATH="$PWD/helper/bin:$PATH" "$@"; }
sh helper/build.sh 2>/dev/null
KEYCHAIN="$E2E/home/Library/Keychains/test.keychain-db"
# A new one each time, as listing what earlier runs left in it is slow.
isolated security delete-keychain "$KEYCHAIN" 2>/dev/null || true
isolated security create-keychain -p test "$KEYCHAIN"
isolated security default-keychain -s "$KEYCHAIN"
isolated security list-keychains -s "$KEYCHAIN"
isolated security unlock-keychain -p test "$KEYCHAIN"
isolated security set-keychain-settings "$KEYCHAIN"
case "$(isolated security default-keychain)" in
  *"$KEYCHAIN"*) ;;
  *) echo "The test keychain is not the default one; stopping before anything is saved." >&2; exit 1 ;;
esac
