# The database that ships in the APK

The two JSON files in this directory are **generated, not committed** (see `.gitignore`). They are
built by `../tools/build_data.mjs` from one public-domain source, and the build pins that source by
hash so a change upstream is a failure rather than a silent substitution.

| | |
| --- | --- |
| Source | Webster's Revised Unabridged Dictionary (1913), G. & C. Merriam Co. |
| Licence | public domain (published 1913 in the United States; copyright expired) |
| Text | `https://raw.githubusercontent.com/matthewreagan/WebstersEnglishDictionary/master/dictionary.json` - a JSON conversion of the public-domain text, one object `{ "word": "definition", ... }` |
| Source sha256 | `05f8e3cfe24a22f0e1d512389d21fde91b65149cc6f53b90bde42c2672665e97` (22,970,019 bytes) |
| Entries | 102,217 headwords |

Build them:

```sh
curl -fsSL -o /tmp/webster.json https://raw.githubusercontent.com/matthewreagan/WebstersEnglishDictionary/master/dictionary.json
sha256sum /tmp/webster.json          # must be the hash above
node apps/dictionary/tools/build_data.mjs /tmp/webster.json apps/dictionary/assets
```

The output, and the hashes the build produces today:

| file | bytes | sha256 |
| --- | --- | --- |
| `dictionary.json` | 2,070,710 | `039d62ccaa058aa970e1d237240d4867dbccc4c2d24d933fa784fb63a22030f0` |
| `definitions.ndjson` | 21,253,652 | `7da0a59f5f4b014fcb86652dc5423fb9dcf1ded9e515a028a08b95b6dfeb04a2` |

The definitions are reproduced verbatim, including the 1913 spellings and the typographic
conventions of the printed dictionary. Nothing is modernised and no entry is dropped except one
with an empty definition (there are none in this source).
