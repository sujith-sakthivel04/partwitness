# Canonical JSON and `payloadHash`

Clients (web now, Kotlin later) must produce byte-identical output. `canonical-vectors.json` is the shared test data.

## Canonical JSON

- Allowed values: objects, arrays, strings, integers, booleans, `null`. Anything else is an error (no `undefined`, no fractions, no `NaN`/`Infinity`, no integers outside ±(2^53 − 1)). `-0` is written `0`.
- Object keys are sorted ascending by Unicode code point, which equals UTF-8 byte order. This differs from UTF-16 code-unit order for characters above U+FFFF, so do not use a plain string `<` compare on UTF-16 strings. Array order is preserved.
- No whitespace anywhere.
- Strings are written with the ECMAScript `JSON.stringify` escapes and nothing else: `\"`, `\`, `\b`, `\f`, `\n`, `\r`, `\t`, other code points below U+0020 as `\u00xx` (lowercase hex), lone surrogates as `\udxxx` (lowercase hex). Every other character is written literally. No Unicode normalization.
- Numbers are plain base-10 integers with no sign for zero and no exponent or leading zeros.
- The output is encoded as UTF-8.

## `payloadHash`

`payloadHash` = lowercase hex SHA-256 of the UTF-8 bytes of the canonical JSON of the observation object with these keys removed: `receivedAt`, `actorUid`, `payloadHash`.

The hashed keys are: `baseRevision`, `catalogVersion`, `engine`, `manufacturer`, `matchResult`, `modelId`, `opId`, `partNumber`, `promptVersion`, `revision`, `tokenRefs`. Any other key present is hashed too, so clients must not add fields that the server rules do not allow.

Firestore rules check only that `payloadHash` is 64 lowercase hex characters. They cannot recompute it. The sync worker uses it to tell a retried write of the same observation (same hash) from an `opId` collision (different hash).

## Vectors

`canonical-vectors.json` has three groups:

- `canonical`: `inputJson` (JSON text) must canonicalize to `expected`.
- `rejects`: `inputJson` must be refused.
- `observation`: `observation` must canonicalize (after removing the excluded keys) to `canonical` and hash to `payloadHash`. `sameHashAs` names another case whose hash must be identical.
