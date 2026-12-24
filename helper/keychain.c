// Keeps Pailful's secret keys in the Keychain: pailful-keychain get|set <connection id>; `set` reads the secret from stdin.
//
// macOS lets only this program read the items it makes. Each holds the fingerprint of the app that saved it, and only
// that app gets the secret back. Any other one, a next version of Pailful too, needs the user's approval.
//
// shortcut: a program written for it can start this one and then turn into Pailful, as the app is known only by its
// process id; do this inside the app once nsh can call the Keychain without being compiled.
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <fts.h>
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

enum { OK = 0, FAILED = 1, REFUSED = 3, SAVE_AGAIN = 10, NOT_FOUND = 44 };
#define MARK "pailful1:"
#define HASH_LENGTH 40
#define HEAD_LENGTH (sizeof MARK - 1 + HASH_LENGTH + 1)
#define MAX_SECRET 65536

static int fail(int code, const char *why) {
  fprintf(stderr, "%s\n", why);
  return code;
}

/// Whether the path changed after the app started. Nobody can set this time back, so an app that ran other code
/// can't put the real files in place and then ask.
static bool newer(const struct stat *info, const struct proc_bsdinfo *app) {
  uint64_t changed = (uint64_t)info->st_ctimespec.tv_sec * 1000000 + (uint64_t)info->st_ctimespec.tv_nsec / 1000;
  return changed >= app->pbi_start_tvsec * 1000000 + app->pbi_start_tvusec;
}

static bool resourcesUntouched(const char *bundle, const struct proc_bsdinfo *app) {
  char contents[PATH_MAX], resources[PATH_MAX];
  struct stat info;
  snprintf(contents, sizeof contents, "%s/Contents", bundle);
  snprintf(resources, sizeof resources, "%s/Resources", contents);
  if (stat(contents, &info) != 0) return true;  // A program on its own, as in development.
  if (newer(&info, app)) return false;
  FTS *tree = fts_open((char *[]){resources, NULL}, FTS_PHYSICAL | FTS_NOCHDIR, NULL);
  if (!tree) return false;
  bool untouched = true;
  for (FTSENT *entry; untouched && (entry = fts_read(tree));) {
    if (entry->fts_info == FTS_DP) continue;
    untouched = entry->fts_info != FTS_ERR && entry->fts_info != FTS_DNR && entry->fts_info != FTS_NS && !newer(entry->fts_statp, app);
  }
  fts_close(tree);
  return untouched;
}

/// The code hash of the app that started this program, once its signature and all its files are checked.
static bool identify(char hash[HASH_LENGTH + 1], char path[PATH_MAX]) {
  pid_t pid = getppid();
  struct proc_bsdinfo app;
  if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &app, sizeof app) != sizeof app) return false;
  CFNumberRef number = CFNumberCreate(NULL, kCFNumberIntType, &pid);
  CFDictionaryRef which = CFDictionaryCreate(NULL, (const void *[]){kSecGuestAttributePid}, (const void *[]){number}, 1,
                                             &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  SecCodeRef code = NULL;
  SecStaticCodeRef files = NULL;
  CFURLRef url = NULL;
  CFDictionaryRef details = NULL;
  if (SecCodeCopyGuestWithAttributes(NULL, which, kSecCSDefaultFlags, &code) != errSecSuccess ||
      SecCodeCheckValidity(code, kSecCSDefaultFlags, NULL) != errSecSuccess ||
      SecCodeCopyStaticCode(code, kSecCSDefaultFlags, &files) != errSecSuccess ||
      SecStaticCodeCheckValidity(files, kSecCSStrictValidate, NULL) != errSecSuccess ||
      SecCodeCopyPath(files, kSecCSDefaultFlags, &url) != errSecSuccess ||
      !CFURLGetFileSystemRepresentation(url, true, (UInt8 *)path, PATH_MAX) || !resourcesUntouched(path, &app) ||
      SecCodeCopySigningInformation(code, kSecCSDefaultFlags, &details) != errSecSuccess)
    return false;
  CFDataRef unique = CFDictionaryGetValue(details, kSecCodeInfoUnique);
  if (!unique || CFDataGetLength(unique) * 2 != HASH_LENGTH) return false;
  for (int i = 0; i < HASH_LENGTH / 2; i++) snprintf(hash + i * 2, 3, "%02x", CFDataGetBytePtr(unique)[i]);
  return getppid() == pid;
}

static bool approved(const char *path) {
  if (getenv("PAILFUL_NEVER_ASK")) return false;
  CFStringRef app = CFStringCreateWithFileSystemRepresentation(NULL, path);
  CFStringRef text = CFStringCreateWithFormat(
      NULL, NULL, CFSTR("%@\n\nAllow this only if you just updated Pailful, or moved to another copy of it."), app);
  CFOptionFlags answer = kCFUserNotificationCancelResponse;
  // Return, and no answer, mean no.
  SInt32 failed = CFUserNotificationDisplayAlert(100, kCFUserNotificationCautionAlertLevel, NULL, NULL, NULL,
                                                 CFSTR("A new version of Pailful wants to use your saved secret key."), text,
                                                 CFSTR("Don’t Allow"), CFSTR("Allow"), NULL, &answer);
  return !failed && (answer & 3) == kCFUserNotificationAlternateResponse;
}

static CFMutableDictionaryRef item(const char *account) {
  CFMutableDictionaryRef query = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
  CFDictionarySetValue(query, kSecAttrService, CFSTR("com.anhld.pailful.secret-key"));
  CFDictionarySetValue(query, kSecAttrAccount, CFStringCreateWithCString(NULL, account, kCFStringEncodingUTF8));
  return query;
}

static int get(const char *account, const char *hash, const char *path) {
  CFMutableDictionaryRef query = item(account);
  CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
  CFDataRef data = NULL;
  OSStatus status = SecItemCopyMatching(query, (CFTypeRef *)&data);
  if (status == errSecItemNotFound) return NOT_FOUND;
  if (status != errSecSuccess) return fail(REFUSED, "The Keychain didn't allow access.");
  const char *bytes = (const char *)CFDataGetBytePtr(data);
  size_t length = (size_t)CFDataGetLength(data);
  // Pailful 0.1.4 saved the secret alone, and macOS has just asked the user about it.
  bool marked = length >= HEAD_LENGTH && memcmp(bytes, MARK, sizeof MARK - 1) == 0;
  bool same = marked && memcmp(bytes + sizeof MARK - 1, hash, HASH_LENGTH) == 0;
  if (marked && !same && !approved(path)) return fail(REFUSED, "Another app saved this secret key.");
  size_t head = marked ? HEAD_LENGTH : 0;
  if (fwrite(bytes + head, 1, length - head, stdout) != length - head || fflush(stdout) != 0) return FAILED;
  return same ? OK : SAVE_AGAIN;
}

static int set(const char *account, const char *hash) {
  static char value[HEAD_LENGTH + MAX_SECRET + 1];
  int head = snprintf(value, sizeof value, MARK "%s:", hash);
  size_t length = fread(value + head, 1, MAX_SECRET + 1, stdin);
  if (ferror(stdin) || length > MAX_SECRET) return fail(FAILED, "The secret key can't be read.");
  CFMutableDictionaryRef query = item(account);
  CFDictionarySetValue(query, kSecAttrLabel, CFSTR("Pailful secret key"));
  CFDictionarySetValue(query, kSecValueData, CFDataCreate(NULL, (const UInt8 *)value, head + (CFIndex)length));
  return SecItemAdd(query, NULL) == errSecSuccess ? OK : fail(FAILED, "The Keychain refused to save.");
}

int main(int count, char **args) {
  if (count != 3) return fail(FAILED, "usage: pailful-keychain get|set <connection id>");
  char hash[HASH_LENGTH + 1], path[PATH_MAX];
  if (!identify(hash, path)) return fail(REFUSED, "The app was changed.");
  if (strcmp(args[1], "get") == 0) return get(args[2], hash, path);
  if (strcmp(args[1], "set") == 0) return set(args[2], hash);
  return fail(FAILED, "usage: pailful-keychain get|set <connection id>");
}
