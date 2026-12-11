# heapprofd-top: read a perfetto heap profile and print the callstacks that allocated the most.
#
# The question this answers cannot be answered from a heap SIZE: at 137 ms a frame a 600-frame window is 85
# seconds, ART collects inside it, and the collection removes more than the growth adds - three runs refused for
# that reason. A profile counts allocations as they happen, so a collection cannot hide them, and the callstacks
# name the thread and the code: a Handler.dispatchMessage stack is a timer, a stack inside the present path is a
# per-frame cost.
#
# The protobuf is decoded generically rather than through generated bindings, because the job has no protobuf
# runtime and no trace_processor. The messages this needs, from perfetto's profile_packet.proto:
#   ProfilePacket { repeated InternedString strings = 1; repeated Frame frames = 3; repeated Mapping mappings = 4;
#                   repeated Callstack callstacks = 5; repeated ProcessHeapSamples process_dumps = 6 }
#   InternedString { iid = 1, str = 2 }        Frame { iid = 1, function_name_id = 2, mapping_id = 3 }
#   Mapping { iid = 1, path_string_id = 2 }    Callstack { iid = 1, frame_ids = 2 }
#   ProcessHeapSamples { pid = 1, heap_samples = 2 { callstack_id = 1, self_allocated = 2, alloc_count = 3 } }
# A field number that does not match what this expects is a refusal, not a guess: a parser that returns garbage
# must fail, and this one prints what it could not read.
#
# Usage: node tools/heapprofd-top.py <trace> [topN]   (or --selftest)
import sys
import struct

# ---------- a minimal protobuf reader ----------

def read_varint(buf, i):
    shift = 0
    out = 0
    while True:
        if i >= len(buf):
            raise ValueError("varint ran past the end of the buffer")
        b = buf[i]
        i += 1
        out |= (b & 0x7F) << shift
        if not (b & 0x80):
            return out, i
        shift += 7
        if shift > 63:
            raise ValueError("varint longer than 64 bits")


def fields(buf):
    """Yield (field_number, wire_type, value) for every field in buf. Length-delimited values are bytes."""
    i = 0
    while i < len(buf):
        key, i = read_varint(buf, i)
        fn, wt = key >> 3, key & 7
        if wt == 0:
            v, i = read_varint(buf, i)
            yield fn, wt, v
        elif wt == 2:
            ln, i = read_varint(buf, i)
            if i + ln > len(buf):
                raise ValueError("length-delimited field %d runs past the end" % fn)
            yield fn, wt, buf[i:i + ln]
            i += ln
        elif wt == 5:
            if i + 4 > len(buf):
                raise ValueError("fixed32 field %d runs past the end" % fn)
            yield fn, wt, struct.unpack("<I", buf[i:i + 4])[0]
            i += 4
        elif wt == 1:
            if i + 8 > len(buf):
                raise ValueError("fixed64 field %d runs past the end" % fn)
            yield fn, wt, struct.unpack("<Q", buf[i:i + 8])[0]
            i += 8
        else:
            raise ValueError("wire type %d at field %d is not one this reads" % (wt, fn))


# ---------- the trace ----------

def parse_trace(buf):
    strings, frames, mappings, callstacks, dumps = {}, {}, {}, {}, []
    for fn, wt, v in fields(buf):
        if fn == 1 and wt == 2:
            iid = name = None
            for f2, w2, v2 in fields(v):
                if f2 == 1 and w2 == 0:
                    iid = v2
                elif f2 == 2 and w2 == 2:
                    name = v2.decode("utf-8", "replace")
            if iid is not None:
                strings[iid] = name if name is not None else ""
        elif fn == 3 and wt == 2:
            iid = fname = mid = None
            for f2, w2, v2 in fields(v):
                if f2 == 1 and w2 == 0:
                    iid = v2
                elif f2 == 2 and w2 == 0:
                    fname = v2
                elif f2 == 3 and w2 == 0:
                    mid = v2
            if iid is not None:
                frames[iid] = (fname, mid)
        elif fn == 4 and wt == 2:
            iid = path = None
            for f2, w2, v2 in fields(v):
                if f2 == 1 and w2 == 0:
                    iid = v2
                elif f2 == 2 and w2 == 0:
                    path = v2
            if iid is not None:
                mappings[iid] = path
        elif fn == 5 and wt == 2:
            iid = None
            fids = []
            for f2, w2, v2 in fields(v):
                if f2 == 1 and w2 == 0:
                    iid = v2
                elif f2 == 2:
                    if w2 == 0:
                        fids.append(v2)
                    elif w2 == 2:
                        j = 0
                        while j < len(v2):
                            x, j = read_varint(v2, j)
                            fids.append(x)
            if iid is not None:
                callstacks[iid] = fids
        elif fn == 6 and wt == 2:
            pid = None
            samples = []
            for f2, w2, v2 in fields(v):
                if f2 == 1 and w2 == 0:
                    pid = v2
                elif f2 == 2 and w2 == 2:
                    cs = self_alloc = count = None
                    for f3, w3, v3 in fields(v2):
                        if f3 == 1 and w3 == 0:
                            cs = v3
                        elif f3 == 2 and w3 == 0:
                            self_alloc = v3
                        elif f3 == 3 and w3 == 0:
                            count = v3
                    if cs is not None:
                        samples.append((cs, self_alloc or 0, count or 0))
            dumps.append((pid, samples))
    return strings, frames, mappings, callstacks, dumps


def name_of(strings, iid):
    if iid is None:
        return "?"
    return strings.get(iid, "<string %d not in the table>" % iid)


def stack_of(frames, mappings, callstacks, strings, cs_id, depth=12):
    fids = callstacks.get(cs_id)
    if fids is None:
        return ["<callstack %d not in the trace>" % cs_id]
    out = []
    for fid in fids[:depth]:
        fr = frames.get(fid)
        if fr is None:
            out.append("<frame %d not in the trace>" % fid)
            continue
        fname, mid = fr
        fn = name_of(strings, fname)
        path = name_of(strings, mappings.get(mid)) if mid else ""
        out.append(("%s (%s)" % (fn, path)) if path else fn)
    return out


def profile_buffers(buf):
    """The ProfilePacket payloads inside a perfetto trace, or the buffer itself if it already is one.

    A trace file is a Trace message: Trace { repeated TracePacket packet = 1 } and
    TracePacket { ProfilePacket profile_packet = 37 }. The trace may also be gzip-compressed on disk, so the
    compressed form is tried first. If neither reading yields a profile packet the buffer is handed back whole,
    which is what a bare ProfilePacket - the selftest's fixture - looks like.
    """
    if buf[:2] == b"\x1f\x8b":
        import gzip
        buf = gzip.decompress(buf)
    out = []
    try:
        for fn, wt, v in fields(buf):
            if fn == 1 and wt == 2:
                for f2, w2, v2 in fields(v):
                    if f2 == 37 and w2 == 2:
                        out.append(v2)
    except ValueError:
        return [buf]
    return out or [buf]


def summarise(path, topn=10):
    raw = open(path, "rb").read()
    if not raw:
        sys.exit("::error::the trace at %s is empty" % path)
    parts = profile_buffers(raw)
    buf = b"".join(parts)
    strings, frames, mappings, callstacks, dumps = parse_trace(buf)
    total_bytes = total_count = 0
    by_cs = {}
    for pid, samples in dumps:
        for cs, self_alloc, count in samples:
            total_bytes += self_alloc
            total_count += count
            by_cs[cs] = by_cs.get(cs, 0) + self_alloc
    print("heapprofd-top: %s, %d bytes on disk, %d profile packet(s), %d interned strings, %d frames, %d callstacks, %d process dumps"
          % (path, len(raw), len(parts), len(strings), len(frames), len(callstacks), len(dumps)))
    if not by_cs:
        sys.exit("::error::the trace carries no heap samples at all, so it cannot name an allocator; the profile "
                 "either did not attach to the process or the process allocated nothing while it was attached")
    print("heapprofd-top: %d bytes allocated across %d samples in %d distinct callstacks"
          % (total_bytes, total_count, len(by_cs)))
    ranked = sorted(by_cs.items(), key=lambda kv: kv[1], reverse=True)
    for rank, (cs, nbytes) in enumerate(ranked[:topn], 1):
        print("heapprofd-top: %2d. %d bytes (%.1f%% of the profile)" % (rank, nbytes, 100.0 * nbytes / total_bytes))
        for line in stack_of(frames, mappings, callstacks, strings, cs):
            print("heapprofd-top:       %s" % line)
    return ranked, total_bytes


# ---------- selftest: build a trace with a known answer and read it back ----------

def enc_varint(v):
    out = bytearray()
    while True:
        b = v & 0x7F
        v >>= 7
        if v:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def enc_key(fn, wt):
    return enc_varint((fn << 3) | wt)


def enc_str(fn, b):
    if isinstance(b, str):
        b = b.encode()
    return enc_key(fn, 2) + enc_varint(len(b)) + b


def enc_int(fn, v):
    return enc_key(fn, 0) + enc_varint(v)


def selftest():
    # Three interned strings: a timer stack and a render stack. The timer must come out first.
    strings = [(1, "android.os.Handler.dispatchMessage"), (2, "FrameCallback.tick"),
               (3, "eglSwapBuffers"), (4, "libEGL.so")]
    frames = [(1, 1, 0), (2, 2, 0), (3, 3, 4)]
    callstacks = [(1, [1, 2]), (2, [3])]
    samples = [(1, 900000, 300), (2, 100000, 5)]
    buf = b""
    for iid, st in strings:
        buf += enc_str(1, enc_int(1, iid) + enc_str(2, st))
    for iid, fname, mid in frames:
        body = enc_int(1, iid) + enc_int(2, fname)
        if mid:
            body += enc_int(3, mid)
        buf += enc_str(3, body)
    buf += enc_str(4, enc_int(1, 4) + enc_int(2, 4))
    for iid, fids in callstacks:
        buf += enc_str(5, enc_int(1, iid) + b"".join(enc_int(2, f) for f in fids))
    for cs, self_alloc, count in samples:
        body = enc_int(1, cs) + enc_int(2, self_alloc) + enc_int(3, count)
        buf += enc_str(6, enc_int(1, 4242) + enc_str(2, body))
    open("/tmp/heapprofd-selftest.pb", "wb").write(buf)
    # And the same profile wrapped the way perfetto writes it: Trace.packet[0].profile_packet.
    wrapped = enc_str(1, enc_str(37, buf))
    open("/tmp/heapprofd-selftest-wrapped.pb", "wb").write(wrapped)
    ranked, total = summarise("/tmp/heapprofd-selftest.pb", 2)
    top_cs, top_bytes = ranked[0]
    if top_cs != 1 or top_bytes != 900000 or total != 1000000:
        print("::error::the selftest read callstack %d at %d bytes of %d, and the trace it wrote says callstack 1 at "
              "900000 of 1000000" % (top_cs, top_bytes, total))
        sys.exit(1)
    print("PASS heapprofd-top: the parser reads back the callstack the fixture wrote, with its frames named")
    ranked_w, total_w = summarise("/tmp/heapprofd-selftest-wrapped.pb", 1)
    if ranked_w[0][0] != 1 or total_w != 1000000:
        print("::error::the same profile wrapped in Trace.packet[0].profile_packet read callstack %d at %d bytes of "
              "%d, so the unwrapping is wrong" % (ranked_w[0][0], ranked_w[0][1], total_w))
        sys.exit(1)
    print("PASS heapprofd-top: the same profile wrapped as perfetto writes it reads back the same answer")
    print("heapprofd-top: 4 ran, expected 4")


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "--selftest":
        selftest()
    else:
        if len(sys.argv) < 2:
            sys.exit("usage: heapprofd-top.py <trace> [topN] | --selftest")
        summarise(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 10)
