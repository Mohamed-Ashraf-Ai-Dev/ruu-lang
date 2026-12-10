#!/usr/bin/env python3
"""Read the signing certificate out of an APK's APK Signature Scheme v2/v3 block.

Usage: apk-cert.py <apk> <expected-cert-sha256-hex>

Exit 0 only when a v2 signer certificate's SHA-256 equals the expected value. The delivery APK has
to carry the same signing identity as the copy already on the phone, or installing it over that copy
fails and the app has to be uninstalled first, which throws away the user's data. File size and
build logs cannot answer that question: the certificate can, so this reads it out of the archive.

Written out here instead of calling apksigner because the build container has no build-tools
installed at that point, and because this has to work on the bytes the build actually produced.
"""
import hashlib
import struct
import sys

MAGIC = b'APK Sig Block 42'
BLOCKS = (('v2', 0x7109871a), ('v3', 0xf05368c0), ('v3.1', 0x1b93ad61))


def u32(b, o):
    return struct.unpack_from('<I', b, o)[0], o + 4


def u64(b, o):
    return struct.unpack_from('<Q', b, o)[0], o + 8


def length_prefixed(b, o):
    n, o = u32(b, o)
    return b[o:o + n], o + n


def certs_from_signers(blob):
    """Every signer's first certificate, in DER, from a v2/v3 block body."""
    seq, _ = length_prefixed(blob, 0)
    out = []
    o = 0
    while o < len(seq):
        signer, o = length_prefixed(seq, o)
        so = 0
        signed_data, so = length_prefixed(signer, so)
        # signatures and public key follow; the certificates live in the signed data.
        d = 0
        _digests, d = length_prefixed(signed_data, d)
        certs, d = length_prefixed(signed_data, d)
        c = 0
        while c < len(certs):
            der, c = length_prefixed(certs, c)
            out.append(der)
    return out


def read(path):
    b = open(path, 'rb').read()
    eocd = b.rfind(b'PK\x05\x06')
    if eocd < 0:
        raise SystemExit('no end-of-central-directory record: this is not a zip/APK')
    cd = struct.unpack_from('<I', b, eocd + 16)[0]
    if b[cd - 16:cd] != MAGIC:
        raise SystemExit('no APK Signing Block before the central directory: the APK is unsigned')
    size = struct.unpack_from('<Q', b, cd - 24)[0]
    start = cd - (size + 8)
    o = start + 8
    blocks = {}
    while o < cd - 24:
        ln, o = u64(b, o)
        end = o + ln
        bid, o = u32(b, o)
        blocks[bid] = b[o:end]
        o = end
    found = {}
    for name, bid in BLOCKS:
        if bid in blocks:
            certs = certs_from_signers(blocks[bid])
            if certs:
                found[name] = hashlib.sha256(certs[0]).hexdigest()
    return found, hashlib.sha256(b).hexdigest()


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__.strip().splitlines()[2])
    apk, expected = sys.argv[1], sys.argv[2].strip().lower()
    found, apk_sha = read(apk)
    print('apk %s' % apk)
    print('apk sha256 %s' % apk_sha)
    if not found:
        raise SystemExit('the APK carries no v2 or v3 signer certificate')
    for name, sha in sorted(found.items()):
        print('signature scheme %s: certificate sha256 %s' % (name, sha))
    got = found.get('v2') or found.get('v3')
    if got != expected:
        raise SystemExit(
            'SIGNING CERTIFICATE MISMATCH: the APK is signed by %s, expected %s. Installing this '
            'over the copy already on the phone would fail with a signature mismatch, and the user '
            'would have to uninstall first.' % (got, expected))
    print('certificate matches the delivery key: %s' % expected)


if __name__ == '__main__':
    main()
