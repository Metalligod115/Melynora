"""Transcribe or align an audio file to word-synced lyric lines as JSON.

Used by youtube-import.js for YouTube imports and local lyric sync. Requires
faster-whisper:  pip install faster-whisper
Usage:
  python transcribe.py <audio-file> [model] [--align <lines-json>]
First run downloads the model (~75 MB for tiny.en) and caches it.
"""
from difflib import SequenceMatcher
import json
import re
import sys

CONSONANT_STRIP_RE = re.compile(r"[aeiouy]+")
WORD_CLEAN_RE = re.compile(r"[^a-z0-9']")
NON_LYRIC_RE = re.compile(r"^\[(?:music|applause|laughter|cheering|instrumental)\]$", re.IGNORECASE)
SLANG_EQUIVALENTS = {
    "gonna": "going",
    "wanna": "want",
    "gotta": "got",
    "kinda": "kind",
    "sorta": "sort",
    "outta": "out",
    "lemme": "let",
    "gimme": "give",
    "ya": "you",
    "em": "them",
    "cause": "because",
    "cos": "because",
    "cuz": "because",
    "im": "i'm",
    "dont": "don't",
    "cant": "can't",
    "wont": "won't",
    "aint": "ain't",
}


def normalize_word(text):
    cleaned = WORD_CLEAN_RE.sub("", text.lower()).strip("'")
    if cleaned.endswith("in") and len(cleaned) > 4:
        # Singing often drops the g on -ing ("runnin'" vs "running").
        return cleaned
    return SLANG_EQUIVALENTS.get(cleaned, cleaned)


def word_similarity(a, b):
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if a.endswith("in") and b.endswith("ing") and a[:-2] == b[:-3]:
        return 0.94
    if b.endswith("in") and a.endswith("ing") and b[:-2] == a[:-3]:
        return 0.94
    ratio = SequenceMatcher(None, a, b).ratio()
    if len(a) >= 3 and len(b) >= 3:
        sk_a = CONSONANT_STRIP_RE.sub("", a)
        sk_b = CONSONANT_STRIP_RE.sub("", b)
        if sk_a and sk_a == sk_b:
            ratio = max(ratio, 0.78)
    return ratio


def collect_asr_words(model, audio, hotwords=None):
    base_kwargs = {
        "beam_size": 5,
        "word_timestamps": True,
        "condition_on_previous_text": False,
        "hallucination_silence_threshold": 1.5,
    }
    if hotwords:
        base_kwargs["hotwords"] = hotwords

    segments, info = model.transcribe(
        audio,
        vad_filter=True,
        vad_parameters={"threshold": 0.35, "min_silence_duration_ms": 400},
        **base_kwargs,
    )
    words = extract_words_from_segments(segments)
    if not words:
        # Silero VAD is trained on speech and can skip quiet or reverberant vocals.
        segments, info = model.transcribe(audio, vad_filter=False, **base_kwargs)
        words = extract_words_from_segments(segments)
    return words, float(getattr(info, "duration", 0.0) or 0.0)


def extract_words_from_segments(segments):
    words = []
    for seg_index, segment in enumerate(segments):
        seg_words = getattr(segment, "words", None) or []
        if not seg_words:
            text = (segment.text or "").strip()
            if text and not NON_LYRIC_RE.match(text):
                tokens = text.split()
                span = max(0.05 * len(tokens), float(segment.end) - float(segment.start))
                step = span / max(1, len(tokens))
                for idx, token in enumerate(tokens):
                    w_start = round(float(segment.start) + idx * step, 3)
                    w_end = round(w_start + max(0.05, step), 3)
                    words.append({"text": token, "norm": normalize_word(token), "start": w_start, "end": w_end, "seg": seg_index})
            continue

        seg_start_index = len(words)
        for token in seg_words:
            raw = token.word or ""
            stripped = raw.strip()
            if not stripped or NON_LYRIC_RE.match(stripped):
                continue
            t_start = max(0.0, round(float(token.start), 3))
            t_end = max(t_start + 0.05, round(float(token.end), 3))
            is_continuation = (
                len(words) > seg_start_index
                and not raw.startswith((" ", "\t", "\n"))
                and not re.match(r"^[(\[\"'“]", stripped)
            )
            if is_continuation:
                prev = words[-1]
                prev["text"] += stripped
                prev["norm"] = normalize_word(prev["text"])
                prev["end"] = max(prev["end"], t_end)
            else:
                words.append({"text": stripped, "norm": normalize_word(stripped), "start": t_start, "end": t_end, "seg": seg_index})

    sanitize_word_sequence(words)
    return words


def sanitize_word_sequence(words):
    for index, word in enumerate(words):
        word["start"] = max(0.0, round(float(word["start"]), 3))
        word["end"] = max(word["start"] + 0.05, round(float(word["end"]), 3))
        if index > 0 and word["start"] < words[index - 1]["start"]:
            word["start"] = words[index - 1]["start"]
            word["end"] = max(word["start"] + 0.05, word["end"])
        if index > 0 and words[index - 1]["end"] > word["start"] and word["start"] > words[index - 1]["start"]:
            words[index - 1]["end"] = max(words[index - 1]["start"] + 0.03, word["start"])


def group_words_into_lines(words):
    if not words:
        return []
    lines = []
    current = []

    def flush():
        if not current:
            return
        clean = [{"start": w["start"], "end": w["end"], "text": w["text"]} for w in current]
        lines.append({
            "start": clean[0]["start"],
            "end": clean[-1]["end"],
            "text": " ".join(w["text"] for w in clean),
            "words": clean,
        })
        current.clear()

    for word in words:
        if current:
            prev = current[-1]
            gap = word["start"] - prev["end"]
            char_len = sum(len(w["text"]) + 1 for w in current) + len(word["text"])
            sentence_end = prev["text"].endswith((".", "!", "?"))
            clause_end = prev["text"].endswith((",", ";", ":"))
            if (
                gap >= 0.45
                or (word["seg"] != prev["seg"] and len(current) >= 3)
                or (sentence_end and len(current) >= 2)
                or (clause_end and char_len >= 30)
                or len(current) >= 8
                or char_len >= 44
            ):
                flush()
        current.append(word)
    flush()
    return lines


def expected_word_duration(norm):
    return min(0.75, max(0.16, 0.075 * max(1, len(norm)) + 0.10))


def align_known_lines(input_lines, asr_words, audio_duration):
    known_words = []
    has_hints = False
    line_texts = []
    line_hints = []

    for line_idx, line in enumerate(input_lines):
        text = str(line.get("text") or "").strip()
        if not text:
            continue
        hint_start = line.get("start")
        hint_end = line.get("end")
        if isinstance(hint_start, (int, float)) and hint_start >= 0:
            has_hints = True
            h_start = float(hint_start)
            h_end = float(hint_end) if isinstance(hint_end, (int, float)) and hint_end > h_start else h_start + 3.0
        else:
            h_start = None
            h_end = None

        tokens = text.split()
        if not tokens:
            continue
        out_line_idx = len(line_texts)
        line_texts.append(text)
        line_hints.append((h_start, h_end))
        for tok in tokens:
            known_words.append({
                "line": out_line_idx,
                "text": tok,
                "norm": normalize_word(tok),
                "hint_start": h_start,
                "hint_end": h_end,
            })

    K = len(known_words)
    N = len(asr_words)
    if K == 0 or N == 0:
        return None

    # Banded Needleman-Wunsch alignment keeps even long songs fast while finding optimal anchors.
    half_band = max(160, N // 3) if K * N > 450_000 else N + 1
    gap_k = -0.6
    gap_a = -0.4
    neg_inf = -1e9

    back = [None] * K
    prev_dp = [j * gap_a for j in range(N + 1)]
    prev_lo = 0

    for i in range(K):
        kw = known_words[i]
        k_norm = kw["norm"]
        h_start = kw["hint_start"]
        center = int((i / max(1, K)) * N)
        lo = max(1, center - half_band)
        hi = min(N, center + half_band)
        curr_dp = {}
        curr_dp[lo - 1] = neg_inf if lo > 1 else (i + 1) * gap_k
        row_back = {}

        for j in range(lo, hi + 1):
            aw = asr_words[j - 1]
            sim = word_similarity(k_norm, aw["norm"])
            if sim >= 0.99:
                m_score = 3.0
            elif sim >= 0.72:
                m_score = 2.0 * sim
            elif sim >= 0.55 and min(len(k_norm), len(aw["norm"])) >= 3:
                m_score = 0.5 * sim
            else:
                m_score = -2.0

            if h_start is not None:
                dt = abs(aw["start"] - h_start)
                if dt <= 15.0:
                    m_score += 0.25 * (1.0 - dt / 15.0)
                elif dt > 25.0:
                    m_score -= 1.5

            if isinstance(prev_dp, dict):
                diag = prev_dp.get(j - 1, neg_inf)
                up = prev_dp.get(j, neg_inf)
            else:
                diag = prev_dp[j - 1] if 0 <= j - 1 < len(prev_dp) else neg_inf
                up = prev_dp[j] if 0 <= j < len(prev_dp) else neg_inf

            left = curr_dp.get(j - 1, neg_inf)
            best_diag = diag + m_score
            best_up = up + gap_k
            best_left = left + gap_a

            if best_diag >= best_up and best_diag >= best_left:
                curr_dp[j] = best_diag
                row_back[j] = (0, m_score > 0.0)
            elif best_up >= best_left:
                curr_dp[j] = best_up
                row_back[j] = (1, False)
            else:
                curr_dp[j] = best_left
                row_back[j] = (2, False)

        prev_dp = curr_dp
        prev_lo = lo
        back[i] = row_back

    # Backtrack from the best reachable cell in the final row.
    i = K - 1
    if isinstance(prev_dp, dict):
        j = max(prev_dp, key=prev_dp.get)
    else:
        j = N
    matched = [None] * K
    while i >= 0 and j > 0:
        row_back = back[i]
        step, accepted = row_back.get(j, (1, False))
        if step == 0:
            if accepted:
                matched[i] = (asr_words[j - 1]["start"], asr_words[j - 1]["end"])
            i -= 1
            j -= 1
        elif step == 1:
            i -= 1
        else:
            j -= 1

    matched_pairs = [(idx, span) for idx, span in enumerate(matched) if span is not None]
    matched_count = len(matched_pairs)
    if has_hints and (matched_count < 3 or matched_count / K < 0.15):
        return None
    if not has_hints and (matched_count < 2 or matched_count / K < 0.10):
        return None

    median_offset = 0.0
    if has_hints:
        offsets = sorted(span[0] - known_words[idx]["hint_start"] for idx, span in matched_pairs if known_words[idx]["hint_start"] is not None)
        if offsets:
            median_offset = offsets[len(offsets) // 2]

    word_times = list(matched)
    # Fill unmatched runs without stretching words across instrumental gaps.
    idx = 0
    while idx < K:
        if word_times[idx] is not None:
            idx += 1
            continue
        run_start = idx
        while idx < K and word_times[idx] is None:
            idx += 1
        run_end = idx - 1

        prev_end = word_times[run_start - 1][1] if run_start > 0 else 0.0
        next_start = word_times[run_end + 1][0] if run_end + 1 < K else max(prev_end + 1.0, audio_duration or (prev_end + 2.0))
        if next_start <= prev_end:
            next_start = prev_end + 0.08 * (run_end - run_start + 1)

        # Group the unmatched run by line so line boundaries can respect hints/pauses.
        line_groups = []
        cursor = run_start
        while cursor <= run_end:
            l_id = known_words[cursor]["line"]
            g_start = cursor
            while cursor <= run_end and known_words[cursor]["line"] == l_id:
                cursor += 1
            line_groups.append((l_id, g_start, cursor - 1))

        durs = [expected_word_duration(known_words[k]["norm"]) for k in range(run_start, run_end + 1)]
        total_expected = sum(durs)
        available = next_start - prev_end

        if len(line_groups) == 1 and available <= total_expected * 2.2:
            # Short intra-line or single-phrase gap: distribute proportionally.
            t = prev_end
            for k in range(run_start, run_end + 1):
                w_dur = available * (expected_word_duration(known_words[k]["norm"]) / total_expected)
                word_times[k] = (t, t + max(0.05, w_dur))
                t += w_dur
            continue

        # Larger gap (likely spans an instrumental break or multiple missed lines).
        left_bound = prev_end
        for g_pos, (l_id, g_start, g_end) in enumerate(line_groups):
            g_durs = [expected_word_duration(known_words[k]["norm"]) for k in range(g_start, g_end + 1)]
            g_expected = sum(g_durs)
            is_tail_of_prev = run_start > 0 and g_pos == 0 and known_words[run_start - 1]["line"] == l_id
            is_head_of_next = run_end + 1 < K and g_pos == len(line_groups) - 1 and known_words[run_end + 1]["line"] == l_id

            if is_tail_of_prev:
                span_start = left_bound
                span_end = min(next_start, span_start + g_expected)
            elif is_head_of_next:
                span_end = next_start
                span_start = max(left_bound, span_end - g_expected)
            elif has_hints and line_hints[l_id][0] is not None:
                h_s, h_e = line_hints[l_id]
                shifted_s = max(left_bound, h_s + median_offset)
                shifted_e = min(next_start, max(shifted_s + 0.2, h_e + median_offset))
                if shifted_e - shifted_s > g_expected * 2.0:
                    shifted_e = min(next_start, shifted_s + g_expected)
                span_start, span_end = shifted_s, shifted_e
            else:
                remaining_groups = len(line_groups) - g_pos
                frac = (next_start - left_bound) / remaining_groups
                span_start = left_bound
                span_end = min(next_start, span_start + min(frac, g_expected))

            span_avail = max(0.05 * (g_end - g_start + 1), span_end - span_start)
            t = span_start
            for idx_in_g, k in enumerate(range(g_start, g_end + 1)):
                w_dur = span_avail * (g_durs[idx_in_g] / g_expected)
                word_times[k] = (t, t + max(0.05, w_dur))
                t += w_dur
            left_bound = max(left_bound, t)

    # Assemble lines and enforce monotonic word timings.
    per_line_words = [[] for _ in range(len(line_texts))]
    prev_word_start = 0.0
    for k, kw in enumerate(known_words):
        w_start, w_end = word_times[k]
        w_start = max(prev_word_start, round(w_start, 3))
        w_end = max(w_start + 0.05, round(w_end, 3))
        prev_word_start = w_start
        per_line_words[kw["line"]].append({"start": w_start, "end": w_end, "text": kw["text"]})

    output = []
    for l_idx, w_list in enumerate(per_line_words):
        if not w_list:
            continue
        for wi in range(len(w_list) - 1):
            if w_list[wi]["end"] > w_list[wi + 1]["start"] and w_list[wi + 1]["start"] > w_list[wi]["start"]:
                w_list[wi]["end"] = max(w_list[wi]["start"] + 0.03, w_list[wi + 1]["start"])
        output.append({
            "start": w_list[0]["start"],
            "end": w_list[-1]["end"],
            "text": line_texts[l_idx],
            "words": w_list,
        })
    return output or None


def build_hotwords(input_lines, limit=80):
    seen = set()
    tokens = []
    for line in input_lines:
        for raw in str(line.get("text") or "").split():
            norm = normalize_word(raw)
            if len(norm) >= 3 and norm not in seen:
                seen.add(norm)
                tokens.append(norm)
                if len(tokens) >= limit:
                    return " ".join(tokens)
    return " ".join(tokens)


def parse_args(argv):
    audio = argv[1]
    model_name = "tiny.en"
    align_path = None
    positional = []
    idx = 2
    while idx < len(argv):
        if argv[idx] == "--align" and idx + 1 < len(argv):
            align_path = argv[idx + 1]
            idx += 2
        else:
            positional.append(argv[idx])
            idx += 1
    if positional:
        model_name = positional[0]
    return audio, model_name, align_path


def main():
    audio, model_name, align_path = parse_args(sys.argv)
    align_lines = None
    if align_path:
        with open(align_path, "r", encoding="utf-8-sig") as handle:
            align_lines = json.load(handle)

    from faster_whisper import WhisperModel

    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    hotwords = build_hotwords(align_lines) if align_lines else None
    asr_words, duration = collect_asr_words(model, audio, hotwords=hotwords)

    if align_lines:
        aligned = align_known_lines(align_lines, asr_words, duration)
        lines = aligned if aligned is not None else []
    else:
        lines = group_words_into_lines(asr_words)

    print(json.dumps(lines))


if __name__ == "__main__":
    main()
