import { messageOf } from "./format";

/** Turns a failure into one line the user can act on. */
export function friendlyConnectionError(error: unknown, hasBucketFilter: boolean): string {
  const raw = messageOf(error);
  const has = (...words: string[]) => words.some((word) => raw.toLowerCase().includes(word));
  if (has("accessdenied", "not authorized", "forbidden", "listbuckets")) {
    return hasBucketFilter
      ? "Access denied. Check the access key has read access to the listed bucket(s)."
      : "Access denied. If the key is bucket-scoped, list bucket name(s) in the Buckets field below.";
  }
  if (has("signaturedoesnotmatch")) return "Wrong Secret Access Key. Re-paste it — extra whitespace is the usual cause.";
  if (has("invalidaccesskeyid")) return "Unknown Access Key ID for this provider.";
  if (has("nosuchbucket")) return "Bucket not found. Check the name and region.";
  if (has("dns", "connection refused", "could not connect", "timed out", "network", "fetch failed", "econn", "resolve host")) {
    return "Couldn't reach the endpoint. Check the URL and your internet connection.";
  }
  const line = raw.split("\n", 1)[0]!.trim();
  return line.length > 200 ? `${line.slice(0, 197)}…` : line;
}
